/**
 * stock-locations.suite.ts — a shop's own stock locations, against a real Postgres and the real engine.
 *
 * What a mock cannot prove: that Medusa sells from the shop's own location, that shipping takes the units from the place
 * they were reserved (it used to name the platform's oldest location), and that another shop's stock never moves.
 * A SUITE mounted inside money-path.integration.spec.ts's one runner (see in-person-sale.suite.ts for why).
 */
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils'
import { addToCartWorkflow, completeCartWorkflow, createCartWorkflow, createOrderFulfillmentWorkflow, createPaymentCollectionForCartWorkflow, createRegionsWorkflow } from '@medusajs/medusa/core-flows'
import { SELLER_MODULE } from '../../src/modules/seller'
import { resolveOrderLocationId, resolveShippingOptionIds, setupFulfillmentInfrastructure } from '../../src/api/store/_utils/fulfillment'
import { createSellerProduct } from '../../src/api/store/_utils/seller-product-create'
import { updateSellerProduct } from '../../src/api/store/_utils/seller-product-update'
import { createShopLocation, listShopLocations, readProductStock, setProductStock, updateShopLocation } from '../../src/api/store/_utils/shop-locations'

const NORTE = { name: 'Canal del Norte', address: 'Canal del Norte 1', city: 'Ciudad de México' }
const SUR = { name: 'Bodega Sur', address: 'Calzada 2' }

export function stockLocationsSuite(getContainer: () => any, api: any) {
  describe('stock locations — each shop sells and ships from its own shelves', () => {
    const ENV_KEYS = ['MEDUSA_MXN_REGION_ID', 'MEDUSA_MX_OPERATING_CHANNEL_ID', 'MEDUSA_SALES_CHANNEL_ID', 'MEDUSA_STOCK_LOCATION_ID', 'MEDUSA_INTERNAL_SECRET'] as const
    const savedEnv: Record<string, string | undefined> = {}
    beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k] })
    afterEach(() => {
      for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k]
        else process.env[k] = savedEnv[k]
      }
    })

    let regionId: string
    let channelId: string
    let sharedId: string
    let shop: any
    let neighbour: any

    beforeEach(async () => {
      const container = getContainer()
      const { result: [region] } = await createRegionsWorkflow(container).run({
        input: { regions: [{ name: 'México stock', currency_code: 'mxn', countries: ['mx'], payment_providers: ['pp_cash_cash'] }] },
      })
      regionId = region.id
      const [operating, marketplace] = await container.resolve(Modules.SALES_CHANNEL)
        .createSalesChannels([{ name: 'stock operating' }, { name: 'stock marketplace' }])
      channelId = operating.id
      const [location] = await container.resolve(Modules.STOCK_LOCATION).createStockLocations([{ name: 'México' }])
      sharedId = location.id
      process.env.MEDUSA_MXN_REGION_ID = region.id
      process.env.MEDUSA_MX_OPERATING_CHANNEL_ID = operating.id
      process.env.MEDUSA_SALES_CHANNEL_ID = marketplace.id
      process.env.MEDUSA_STOCK_LOCATION_ID = location.id
      process.env.MEDUSA_INTERNAL_SECRET = 'test-internal'
      await setupFulfillmentInfrastructure(container)
      ;[shop, neighbour] = await container.resolve(SELLER_MODULE).createSellers([
        { slug: 'bonetera', name: 'Bonetera', clerk_user_id: 'user_bonetera', metadata: { operating_market: 'mx' } },
        { slug: 'vecina', name: 'Vecina', clerk_user_id: 'user_vecina', metadata: { operating_market: 'mx' } },
      ])
    })

    async function product(seller: any, title: string, quantity: number) {
      const container = getContainer()
      const created: any = await createSellerProduct(container, seller.id, { title, listing_type: 'product', price_cents: 5000, quantity })
      expect(created.ok).toBe(true)
      const stock: any = await readProductStock(container, seller, created.product_id)
      return { id: created.product_id as string, variantId: stock.variants[0].variant_id as string }
    }

    async function counts(seller: any, productId: string): Promise<Record<string, [number, number]>> {
      const stock: any = await readProductStock(getContainer(), seller, productId)
      return Object.fromEntries(stock.variants[0].locations.map((l: any) => [l.name, [l.available, l.reserved]]))
    }

    async function buy(productId: string, variantId: string, quantity: number): Promise<string> {
      const container = getContainer()
      const { result: cart } = await createCartWorkflow(container).run({
        input: { region_id: regionId, sales_channel_id: channelId, currency_code: 'mxn', email: 'compra@example.com', shipping_address: { country_code: 'mx', first_name: 'A', last_name: 'B', address_1: 'x', city: 'x', postal_code: '1' } as any },
      })
      await addToCartWorkflow(container).run({ input: { cart_id: cart.id, items: [{ variant_id: variantId, quantity }] } })
      const optionId = (await resolveShippingOptionIds(container)).coord
      const option = await container.resolve(Modules.FULFILLMENT).retrieveShippingOption(optionId)
      // The default profile id is cached per process and other suites make their own (see event-seats.suite.ts).
      await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
        'update product_shipping_profile set shipping_profile_id = ? where product_id = ? and deleted_at is null', [option.shipping_profile_id, productId],
      )
      await container.resolve(Modules.CART).addShippingMethods(cart.id, [{ name: 'Acordado', amount: 0, shipping_option_id: optionId, data: {} }])
      const { result: pc } = await createPaymentCollectionForCartWorkflow(container).run({ input: { cart_id: cart.id } })
      await container.resolve(Modules.PAYMENT).createPaymentSession((pc as any).id, { provider_id: 'pp_cash_cash', data: {}, amount: (pc as any).amount, currency_code: 'mxn', context: {} })
      const { result } = await completeCartWorkflow(container).run({ input: { id: cart.id } })
      return (result as any).id
    }

    async function ship(orderId: string) {
      const container = getContainer()
      const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({ entity: 'order', fields: ['id', 'items.*'], filters: { id: orderId } })
      const items = (data[0].items as any[]).map((i) => ({ id: i.id, quantity: Number(i.quantity) }))
      const locationId = await resolveOrderLocationId(container, items)
      const { result } = await createOrderFulfillmentWorkflow(container).run({
        input: { order_id: orderId, items, shipping_option_id: (await resolveShippingOptionIds(container)).coord, ...(locationId ? { location_id: locationId } : {}), no_notification: true } as any,
      })
      return result as any
    }

    it('the first location takes the shop\'s stock with it, and nobody else\'s; an order placed before still ships', async () => {
      const container = getContainer()
      const socks = await product(shop, 'Calcetín', 10)
      const scarf = await product(neighbour, 'Bufanda', 4)
      const before = await buy(socks.id, socks.variantId, 3)

      const created: any = await createShopLocation(container, shop, NORTE)
      expect(created).toMatchObject({ ok: true, location: { name: 'Canal del Norte', city: 'Ciudad de México', main: true }, stock: { moved_units: 7, failed_items: 0 } })
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [7, 0], 'Ubicación general': [0, 3] })
      expect(await counts(neighbour, scarf.id)).toEqual({ 'Ubicación general': [4, 0] })
      expect(await listShopLocations(container, neighbour.id)).toEqual([])

      expect((await ship(before)).location_id).toBe(sharedId)
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [7, 0] })
    })

    it('a new sale reserves and ships from the shop\'s own location', async () => {
      const container = getContainer()
      const norte: any = await createShopLocation(container, shop, NORTE)
      const socks = await product(shop, 'Calcetín', 5)
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [5, 0] })

      const orderId = await buy(socks.id, socks.variantId, 2)
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [3, 2] })
      expect((await ship(orderId)).location_id).toBe(norte.location.id)
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [3, 0] })
    })

    it('two places: each has its count, a sale uses the one that covers it, and one total still works', async () => {
      const container = getContainer()
      await createShopLocation(container, shop, NORTE)
      const sur: any = await createShopLocation(container, shop, SUR)
      expect(sur.location.main).toBe(false)
      const socks = await product(shop, 'Calcetín', 2)
      expect((await setProductStock(container, shop, socks.id, { location_id: sur.location.id, quantity: 6 }) as any).variants[0].total).toBe(8)

      await buy(socks.id, socks.variantId, 5)
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [2, 0], 'Bodega Sur': [1, 5] })

      expect((await updateSellerProduct(container, socks.id, { quantity: 9 }, shop)).ok).toBe(true)
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [8, 0], 'Bodega Sur': [1, 5] })
    })

    it('refuses another shop\'s product or location, a bad count and a repeated name', async () => {
      const container = getContainer()
      const norte: any = await createShopLocation(container, shop, NORTE)
      const socks = await product(shop, 'Calcetín', 5)
      const scarf = await product(neighbour, 'Bufanda', 4)
      expect(await setProductStock(container, neighbour, socks.id, { location_id: sharedId, quantity: 1 })).toMatchObject({ ok: false, status: 404 })
      expect(await setProductStock(container, neighbour, scarf.id, { location_id: norte.location.id, quantity: 1 })).toMatchObject({ ok: false, status: 404 })
      expect(await setProductStock(container, shop, socks.id, { location_id: norte.location.id, quantity: 1.5 })).toMatchObject({ ok: false, status: 422 })
      expect(await updateShopLocation(container, neighbour, norte.location.id, { name: 'Mía' })).toMatchObject({ ok: false, status: 404 })
      expect(await createShopLocation(container, shop, { ...NORTE, name: 'canal del norte' })).toMatchObject({ ok: false, status: 409 })
      expect(await updateShopLocation(container, shop, norte.location.id, { city: 'CDMX' })).toMatchObject({ ok: true, location: { name: 'Canal del Norte', address: 'Canal del Norte 1', city: 'CDMX' } })
      expect((await listShopLocations(container, shop.id))[0]).toMatchObject({ address: 'Canal del Norte 1', city: 'CDMX' })
      expect(await counts(shop, socks.id)).toEqual({ 'Canal del Norte': [5, 0] })
    })

    it('an agent does the same over the internal routes, and nobody gets in without the secret', async () => {
      const headers = { 'x-internal-secret': 'test-internal' }
      const status = (p: Promise<any>) => p.then((r) => r.status, (e) => e.response?.status)
      expect(await status(api.get('/internal/seller-locations?seller_slug=bonetera'))).toBe(401)
      const made = await api.post('/internal/seller-locations', { seller_slug: 'bonetera', ...NORTE }, { headers })
      expect(made.status).toBe(201)
      const socks = await product(shop, 'Calcetín', 5)
      const set = await api.post(`/internal/seller-products/${socks.id}/stock`, { seller_slug: 'bonetera', location_id: made.data.location.id, quantity: 12 }, { headers })
      expect(set.data.variants[0]).toMatchObject({ total: 12, locations: [{ name: 'Canal del Norte', available: 12, reserved: 0 }] })
      expect(await status(api.post(`/internal/seller-products/${socks.id}/stock`, { seller_slug: 'vecina', location_id: made.data.location.id, quantity: 1 }, { headers }))).toBe(404)
    })
  })
}
