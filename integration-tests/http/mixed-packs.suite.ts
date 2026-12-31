/**
 * mixed-packs.suite.ts — a dozen of different prints and sizes is charged at the dozen price, over real HTTP
 * and a real Postgres, and the order records it. What only the real engine can say: that the price written on
 * a cart line survives into the order, that Medusa keeps the lines apart by size, and that the public cart
 * routes can not be used to keep the dozen price on fewer pieces.
 *
 * Mounted inside `money-path.integration.spec.ts`'s one runner (see in-person-sale.suite.ts).
 */
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils'
import { createProductsWorkflow, createRegionsWorkflow } from '@medusajs/medusa/core-flows'
import { SELLER_MODULE } from '../../src/modules/seller'
import { setupFulfillmentInfrastructure } from '../../src/api/store/_utils/fulfillment'
import { updateSellerProduct } from '../../src/api/store/_utils/seller-product-update'

const ENV_KEYS = ['MEDUSA_MXN_REGION_ID', 'MEDUSA_MX_OPERATING_CHANNEL_ID', 'MEDUSA_SALES_CHANNEL_ID', 'MEDUSA_STOCK_LOCATION_ID'] as const
const ADDRESS = { name: 'Ana', phone: '5512345678', line1: 'Calle Roble', ext_number: '12', line2: 'Centro', city: 'Cuauhtémoc', state: 'Ciudad de México', state_code: 'CMX', postal_code: '06000' }
const LADDER = [
  { min_quantity: 1, max_quantity: 2, amount: 9000 },
  { min_quantity: 3, max_quantity: 11, amount: 7500 },
  { min_quantity: 12, max_quantity: null, amount: 6000 },
]

async function statusOf(p: Promise<unknown>): Promise<{ status?: number; data?: any }> {
  try {
    const r = (await p) as { status: number; data: any }
    return { status: r.status, data: r.data }
  } catch (err) {
    const res = (err as { response?: { status?: number; data?: any } }).response
    return { status: res?.status, data: res?.data }
  }
}

export function mixedPacksSuite(getContainer: () => any, api: any, flagOverrides: Map<string, boolean>) {
  describe('mixed packs — pieces of a group count together', () => {
    const savedEnv: Record<string, string | undefined> = {}
    beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k] })
    afterAll(() => {
      for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k]
        else process.env[k] = savedEnv[k]
      }
    })
    afterEach(() => flagOverrides.clear())

    let headers: Record<string, string>
    let regionId: string
    let seller: any
    let vocho: any
    let nopal: any
    let gorra: any

    beforeEach(async () => {
      flagOverrides.set('shipping.correos_enabled', true)
      const container = getContainer()
      const { result: [region] } = await createRegionsWorkflow(container).run({
        input: { regions: [{ name: 'México', currency_code: 'mxn', countries: ['mx'], payment_providers: ['pp_manual_manual'] }] },
      })
      regionId = region.id
      const [channel] = await container.resolve(Modules.SALES_CHANNEL).createSalesChannels([{ name: 'MX' }])
      const [location] = await container.resolve(Modules.STOCK_LOCATION).createStockLocations([{ name: 'MX' }])
      const link = container.resolve(ContainerRegistrationKeys.LINK)
      await link.create({ [Modules.SALES_CHANNEL]: { sales_channel_id: channel.id }, [Modules.STOCK_LOCATION]: { stock_location_id: location.id } })
      Object.assign(process.env, {
        MEDUSA_MXN_REGION_ID: region.id, MEDUSA_MX_OPERATING_CHANNEL_ID: channel.id, MEDUSA_SALES_CHANNEL_ID: channel.id, MEDUSA_STOCK_LOCATION_ID: location.id,
      })
      const [key] = await container.resolve(Modules.API_KEY).createApiKeys([{ title: 'pk', type: 'publishable', created_by: 'test' }])
      await link.create({ [Modules.API_KEY]: { publishable_key_id: key.id }, [Modules.SALES_CHANNEL]: { sales_channel_id: channel.id } })
      headers = { 'x-publishable-api-key': key.token }
      await setupFulfillmentInfrastructure(container as any)
      const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles({ type: 'default' })

      ;[seller] = await container.resolve(SELLER_MODULE).createSellers([{
        slug: 'calcetinera', name: 'Calcetinera', clerk_user_id: 'user_calcetin',
        metadata: {
          operating_market: 'mx',
          settings: {
            // A % for buying several things: it must not come off a dozen price as well.
            bundles: { enabled: true, tiers: [{ min_items: 2, percent_off: 50 }] },
            shipping: { local_pickup: true, correos_enabled: true, envia_enabled: false, origin_address: { name: 'C', street: 'Av. Juárez', number: '5', colonia: 'Centro', city: 'Puebla', state: 'Puebla', state_code: 'PUE', postal_code: '72000' } },
            checkout: { bank_transfer: { enabled: true, clabe: '012180001234567891', bank_name: 'BBVA', account_holder: 'C' } },
          },
        },
      }])
      const make = async (title: string, sizes: string[]) => {
        const { result: [product] } = await createProductsWorkflow(container).run({
          input: { products: [{
            title, status: 'published', shipping_profile_id: profile.id, sales_channels: [{ id: channel.id }], weight: 60,
            metadata: { listing_type: 'product' },
            options: [{ title: 'Talla', values: sizes }],
            variants: sizes.map((s) => ({ title: s, options: { Talla: s }, manage_inventory: false, prices: [{ amount: 9000, currency_code: 'mxn' }] })),
          }] },
        })
        await link.create({ [SELLER_MODULE]: { seller_id: seller.id }, [Modules.PRODUCT]: { product_id: product.id } })
        return product
      }
      vocho = await make('Vocho', ['Chica', 'Grande'])
      nopal = await make('Nopal', ['Chica', 'Grande'])
      gorra = await make('Gorra', ['Única'])
      // Set up the way a seller does it: one price list for every size, and the group they mix in.
      for (const p of [vocho, nopal]) {
        expect(await updateSellerProduct(container, p.id, { variant_tiers: LADDER, tiers_for_all: true, mix_group: ' Calcetines ' }, { id: seller.id, slug: seller.slug })).toMatchObject({ ok: true })
      }
    })

    const size = (product: any, title: string) => product.variants.find((v: any) => v.title === title).id as string

    async function cartWith(lines: Array<[string, number]>): Promise<string> {
      const cart = await api.post('/store/carts', { region_id: regionId, email: 'ana@example.com' }, { headers })
      for (const [variant_id, quantity] of lines) await api.post(`/store/carts/${cart.data.cart.id}/line-items`, { variant_id, quantity }, { headers })
      return cart.data.cart.id
    }
    const checkout = (cartId: string, body: Record<string, unknown> = {}) => statusOf(api.post(`/store/carts/${cartId}/start-checkout`, {
      provider: 'manual', manual_sub_type: 'clabe', fulfillment_method: 'local_pickup', seller_id: seller.id, ...body,
    }, { headers }))
    async function cartNow(cartId: string) {
      const { data: [cart] } = await getContainer().resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: 'cart', fields: ['id', 'metadata', 'items.id', 'items.variant_id', 'items.quantity', 'items.unit_price', 'payment_collection.amount'], filters: { id: cartId },
      })
      return cart as any
    }
    const dozen = (): Array<[string, number]> => [[size(vocho, 'Chica'), 3], [size(vocho, 'Grande'), 3], [size(nopal, 'Chica'), 5], [size(nopal, 'Grande'), 1]]

    it('twelve pairs across prints and sizes are charged and ordered at the dozen price', async () => {
      const cartId = await cartWith(dozen())
      expect(await checkout(cartId)).toMatchObject({ status: 200 })
      expect(Number((await cartNow(cartId)).payment_collection.amount)).toBe(12 * 6000)

      const done = await statusOf(api.post(`/store/carts/${cartId}/complete`, {}, { headers }))
      expect(done.data.type).toBe('order')
      const { data: [order] } = await getContainer().resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: 'order', fields: ['id', 'total', 'items.unit_price', 'items.quantity', 'items.variant_title'], filters: { id: done.data.order.id },
      })
      expect(Number(order.total)).toBe(12 * 6000)
      // Four lines, one per print and size: what to pack, and what comes out of stock.
      expect(order.items.map((i: any) => [i.variant_title, Number(i.quantity), Number(i.unit_price)]).sort()).toEqual([
        ['Chica', 3, 6000], ['Chica', 5, 6000], ['Grande', 1, 6000], ['Grande', 3, 6000],
      ])
    })

    it('eleven pairs pay the price of eleven, and something else in the cart does not make the twelfth', async () => {
      const cartId = await cartWith([[size(vocho, 'Chica'), 11], [size(gorra, 'Única'), 1]])
      expect(await checkout(cartId)).toMatchObject({ status: 200 })
      // 11 at the pack price, untouched by the shop's 50%; the cap is what the 50% applies to.
      expect(Number((await cartNow(cartId)).payment_collection.amount)).toBe(11 * 7500 + 9000 / 2)
    })

    it('the dozen price can not be kept on one pair', async () => {
      const cartId = await cartWith(dozen())
      expect(await checkout(cartId)).toMatchObject({ status: 200 })
      const items = (await cartNow(cartId)).items as any[]
      // Straight through the cart module: whichever public route or future version lets a line change, this holds.
      const carts = getContainer().resolve(Modules.CART)
      await carts.deleteLineItems(items.slice(1).map((i) => i.id))
      await carts.updateLineItems([{ id: items[0].id, quantity: 1, metadata: {} }])

      const done = await statusOf(api.post(`/store/carts/${cartId}/complete`, {}, { headers }))
      expect(done.data?.order).toBeUndefined()
      expect(JSON.stringify(done.data)).toContain('This pack changed after it was priced')
      // Paying again prices the one pair as one pair.
      expect(await checkout(cartId)).toMatchObject({ status: 200 })
      expect(Number((await cartNow(cartId)).items[0].unit_price)).toBe(9000)
    })

    it('shipping: one parcel for the pack, and a rate for one pair is refused for twelve', async () => {
      const rates = async (pieces?: Record<string, number>) => (await api.post('/store/envia/rates', { items: [vocho.id, nopal.id], pieces, address: ADDRESS }, { headers })).data
      const quoteOf = (r: any) => ({ rate_id: r.rateId, carrier: r.carrier, service: r.service, amount_cents: r.amountCents, currency: r.currency, signature: r.signature })
      const pack = await rates({ [vocho.id]: 6, [nopal.id]: 6 })
      expect(pack.package_count).toBe(1)
      const pair = await rates()
      expect(pack.rates[0].amountCents).toBeGreaterThan(pair.rates[0].amountCents)

      const body = { fulfillment_method: 'shipping', shipping_address: ADDRESS }
      expect(await checkout(await cartWith(dozen()), { ...body, shipping_quote: quoteOf(pair.rates[0]) })).toMatchObject({ status: 422, data: { code: 'SHIPPING_QUOTE_INVALID' } })
      const cartId = await cartWith(dozen())
      expect(await checkout(cartId, { ...body, shipping_quote: quoteOf(pack.rates[0]) })).toMatchObject({ status: 200 })
      expect(Number((await cartNow(cartId)).payment_collection.amount)).toBe(12 * 6000 + pack.rates[0].amountCents)
    })

    it('the shop says which products mix, and a new size copies the price list with no stock', async () => {
      const container = getContainer()
      const update = (body: any) => updateSellerProduct(container, vocho.id, body, { id: seller.id, slug: seller.slug })
      expect(await update({ add_option_value: { title: 'Talla', value: 'grande' } })).toMatchObject({ ok: false, status: 422 })
      for (const s of ['Chica', 'Grande']) await container.resolve(Modules.PRODUCT).updateProductVariants(size(vocho, s), { manage_inventory: true })
      expect(await update({ add_option_value: { title: 'Talla', value: 'Niño' } })).toMatchObject({ ok: true })

      const { data } = await api.get('/store/sellers/calcetinera/mixed-packs', { headers })
      expect(data).toMatchObject({ currency: 'MXN', seller_id: seller.id })
      expect(data.groups.map((g: any) => [g.key, g.name, g.products.map((p: any) => p.title)])).toEqual([['calcetines', 'Calcetines', ['Vocho', 'Nopal']]])
      const variants = data.groups[0].products[0].variants as any[]
      expect(variants.map((v) => v.options.Talla).sort()).toEqual(['Chica', 'Grande', 'Niño'])
      const nino = variants.find((v) => v.options.Talla === 'Niño')
      expect(nino).toMatchObject({ available: 0, tiers: LADDER })
      expect(variants.find((v) => v.options.Talla === 'Grande')).toMatchObject({ id: size(vocho, 'Grande'), available: 0, tiers: LADDER })

      expect(await update({ mix_group: '' })).toMatchObject({ ok: true })
      expect((await api.get('/store/sellers/calcetinera/mixed-packs', { headers })).data.groups[0].products).toHaveLength(1)
    })
  })
}
