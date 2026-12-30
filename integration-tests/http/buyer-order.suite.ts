/**
 * buyer-order.suite.ts — who may open and act on an order, against a real Postgres and the real routes.
 *
 * A mock could not have caught what this is for: three routes asked Medusa for customers by `external_id`, a column that
 * does not exist, so returns, pickup confirmations and "I received it" failed for every buyer while all specs passed.
 * A SUITE mounted inside money-path.integration.spec.ts's one runner (see in-person-sale.suite.ts for why).
 */
import { Modules } from '@medusajs/framework/utils'
import { orderKey } from '../../src/lib/order-link'
import { resolveBuyerOrder } from '../../src/api/store/_utils/buyer-order'
import { resolveOrCreateBuyerCustomer } from '../../src/api/store/_utils/clerk-auth'
import { recordVerifiedClerkIdentity } from '../../src/api/store/_utils/clerk-verify'

const SECRET = 'sk_test_order_links'

export function buyerOrderSuite(getContainer: () => any, api: any) {
  describe('buyer orders — with an account, or with the private link', () => {
    const savedSecret = process.env.CLERK_SECRET_KEY
    const realFetch = global.fetch
    let publishable: string
    let mine: any
    let other: any

    /** What Clerk says about each account's addresses. */
    const clerkEmails: Record<string, Array<{ email_address: string; verification: { status: string } | null }>> = {}

    beforeEach(async () => {
      process.env.CLERK_SECRET_KEY = SECRET
      global.fetch = (async (url: any, init?: any) => {
        const user = /api\.clerk\.com\/v1\/users\/(.+)$/.exec(String(url))?.[1]
        if (!user) return realFetch(url, init)
        return new Response(JSON.stringify({ email_addresses: clerkEmails[user] ?? [] }), { status: 200 })
      }) as typeof fetch

      const container = getContainer()
      const [channel] = await container.resolve(Modules.SALES_CHANNEL).createSalesChannels([{ name: 'buyer orders' }])
      const apiKey = container.resolve(Modules.API_KEY)
      const [key] = await apiKey.createApiKeys([{ title: 'pk', type: 'publishable', created_by: 'test' }])
      publishable = key.token
      const { ContainerRegistrationKeys } = await import('@medusajs/framework/utils')
      await container.resolve(ContainerRegistrationKeys.LINK).create({
        [Modules.API_KEY]: { publishable_key_id: key.id }, [Modules.SALES_CHANNEL]: { sales_channel_id: channel.id },
      })
      const make = (email: string, metadata: Record<string, unknown>) => container.resolve(Modules.ORDER).createOrders({
        currency_code: 'mxn', email, metadata,
        items: [{ title: 'Calcetines', quantity: 1, unit_price: 9900 }],
        shipping_address: { first_name: 'Ana', address_1: 'Calle 1' },
      })
      mine = await make('ana@example.com', {
        payment_method: 'manual', fulfillment_state: 'delivered',
        pickup_appointment: { status: 'propuesta', proposed_by: 'seller', date: '2027-01-10', window: '10-12' },
      })
      other = await make('beto@example.com', { payment_method: 'manual' })
    })

    afterEach(() => {
      global.fetch = realFetch
      if (savedSecret === undefined) delete process.env.CLERK_SECRET_KEY
      else process.env.CLERK_SECRET_KEY = savedSecret
    })

    const call = async (method: string, path: string, key?: string | null, body?: unknown) => {
      const r = await api.request({
        method, url: `/store/buyer/me/orders${path}`, data: body,
        headers: { 'x-publishable-api-key': publishable, ...(key ? { 'x-order-key': key } : {}) },
        validateStatus: () => true,
      })
      return { status: r.status, body: r.data }
    }

    it('the private key opens its own order and no other', async () => {
      const key = orderKey(mine.id, SECRET)
      const opened = await call('get', `/${mine.id}`, key)
      expect(opened.status).toBe(200)
      expect(opened.body.order.id).toBe(mine.id)
      expect(opened.body.order.buyer_email).toBe('ana@example.com')

      expect((await call('get', `/${other.id}`, key)).status).toBe(401)
      expect((await call('get', `/${mine.id}`)).status).toBe(401)
      expect((await call('get', '', key)).status).toBe(401) // never the list of orders
    })

    it('without an account: report the payment, confirm the pickup, confirm the delivery, ask for a return', async () => {
      const key = orderKey(mine.id, SECRET)
      expect((await call('post', `/${mine.id}/report-payment`, key, {})).body).toMatchObject({ reported: true })
      expect((await call('patch', `/${mine.id}/pickup-appointment`, key, { action: 'confirm' })).body)
        .toMatchObject({ pickup_appointment_state: 'confirmada' })
      expect((await call('post', `/${mine.id}/confirm-delivery`, key, {})).body).toMatchObject({ confirmed: true })
      const asked = await call('post', `/${mine.id}/return-request`, key, { reason: 'damaged' })
      expect(asked.status).toBe(201)
      expect(asked.body.return_request).toMatchObject({ status: 'requested', buyer_email: 'ana@example.com' })

      const [saved] = await getContainer().resolve(Modules.ORDER).listOrders({ id: mine.id })
      expect(saved.metadata).toMatchObject({
        buyer_reported_paid: true, pickup_appointment: { status: 'confirmada' }, return_request: { reason: 'damaged' },
      })
      expect(saved.metadata.delivery_confirmed_at).toBeTruthy()

      // Every one of them refuses a caller with neither key nor account.
      for (const [m, p] of [['post', 'report-payment'], ['patch', 'pickup-appointment'], ['post', 'confirm-delivery'], ['post', 'return-request'], ['post', 'proof-approve']]) {
        expect({ p, status: (await call(m, `/${other.id}/${p}`, key, {})).status }).toEqual({ p, status: 401 })
      }
    })

    const signedIn = async (user: string, orderId: string) => {
      const req: any = { params: { id: orderId }, headers: {}, scope: getContainer() }
      recordVerifiedClerkIdentity(req, { sub: user } as any)
      return (await resolveBuyerOrder(req, ['status'])).code
    }

    it('an account opens the orders of its verified addresses only', async () => {
      clerkEmails.user_ana = [{ email_address: 'Ana@example.com', verification: { status: 'verified' } }]
      clerkEmails.user_thief = [
        { email_address: 'thief@example.com', verification: { status: 'verified' } },
        { email_address: 'ana@example.com', verification: { status: 'unverified' } },
      ]
      expect(await signedIn('user_ana', mine.id)).toBe(200)
      expect(await signedIn('user_ana', other.id)).toBe(404)
      expect(await signedIn('user_thief', mine.id)).toBe(404)
    })

    it("typing somebody else's email at checkout never links the account to their customer record", async () => {
      const customers = getContainer().resolve(Modules.CUSTOMER)
      const victim = await customers.createCustomers({ email: 'ana@example.com' })
      clerkEmails.user_mallory = [{ email_address: 'mallory@example.com', verification: { status: 'verified' } }]
      const id = await resolveOrCreateBuyerCustomer(getContainer(), { clerkUserId: 'user_mallory', email: 'ana@example.com' })
      expect(id).not.toBe(victim.id)
      expect((await customers.retrieveCustomer(victim.id)).metadata?.clerk_user_id).toBeUndefined()
      expect((await customers.retrieveCustomer(id!)).email).toBe('mallory@example.com')
    })
  })
}
