/**
 * A shop's own stock locations: list, create, edit, and the count of one product in each.
 *
 * Shared by the seller's signed-in routes and the agents' internal ones. Callers prove who the seller is; ownership of
 * the product, the variant and the location is checked here.
 */
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils'
import { createStockLocationsWorkflow, updateStockLocationsWorkflow } from '@medusajs/medusa/core-flows'
import { SELLER_MODULE } from '../../../modules/seller'
import { requireSellerOperatingMarket } from '../../../lib/seller-market'
import { resolveChannelIdsForMarket } from '../../../lib/market-medusa'
import { MARKETS } from '../../../lib/markets'
import { availableAt, readLocationInput, readQuantity } from '../../../lib/stock-plan'
import { pushProductStockToMl } from '../../../lib/ml-stock-push'
import { resolveSellerProductIds } from './seller-catalog-query'
import {
  ensureInventoryLevel,
  ensureSalesChannelLocationLink,
  getVariantInventoryItemId,
  listOwnLocationIds,
  readStockLevels,
  resolveStockLocationId,
  setLocationAvailable,
} from './inventory'

type Scope = { resolve: (key: string) => any }
type Seller = { id: string; metadata?: unknown }
type Refusal = { ok: false; status: number; message: string }

export type ShopLocation = {
  id: string
  name: string
  address: string | null
  city: string | null
  province: string | null
  postal_code: string | null
  /** New stock goes here unless another place is named. */
  main: boolean
}

const MAX_LOCATIONS = 20
const refuse = (status: number, message: string): Refusal => ({ ok: false, status, message })

export async function listShopLocations(scope: Scope, sellerId: string): Promise<ShopLocation[]> {
  const ids = await listOwnLocationIds(scope, sellerId)
  if (!ids.length) return []
  const rows = await scope.resolve(Modules.STOCK_LOCATION)
    .listStockLocations({ id: ids }, { relations: ['address'], take: MAX_LOCATIONS + 1 }) as any[]
  const byId = new Map(rows.map((r) => [r.id, r]))
  return ids.filter((id) => byId.has(id)).map((id, i) => {
    const { name, address } = byId.get(id)
    return {
      id,
      name,
      address: address?.address_1 || null,
      city: address?.city ?? null,
      province: address?.province ?? null,
      postal_code: address?.postal_code ?? null,
      main: i === 0,
    }
  })
}

/** Move what is still for sale from the shared location to the shop's first own one. Reserved units stay for their order. */
async function moveSharedStock(scope: Scope, sellerId: string, from: string, to: string) {
  const products = [...(await resolveSellerProductIds(scope as never, sellerId))]
  if (!products.length) return { moved_units: 0, failed_items: 0 }
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: 'product',
    fields: ['id', 'variants.id', 'variants.manage_inventory', 'variants.inventory_items.inventory_item_id'],
    filters: { id: products },
  })
  const items = new Set<string>()
  for (const p of (data ?? []) as any[]) for (const v of p?.variants ?? []) for (const ii of v?.inventory_items ?? []) {
    if (v.manage_inventory && ii?.inventory_item_id) items.add(ii.inventory_item_id)
  }
  const inventory = scope.resolve(Modules.INVENTORY)
  let moved = 0
  let failed = 0
  for (const item of items) {
    try {
      // The lock Medusa's own reservations take, so a sale cannot land between the two writes.
      moved += await scope.resolve(Modules.LOCKING).execute([item], async () => {
        const level = (await readStockLevels(scope, item)).find((l) => l.location_id === from)
        const units = level ? availableAt(level) : 0
        if (units <= 0) return 0
        await ensureInventoryLevel(scope, item, to, 0)
        await inventory.adjustInventory([
          { inventoryItemId: item, locationId: from, adjustment: -units },
          { inventoryItemId: item, locationId: to, adjustment: units },
        ])
        return units
      }, { timeout: 30 })
    } catch (e) {
      failed++
      console.error('[shop-locations] could not move stock', { item, from, to }, e)
    }
  }
  return { moved_units: moved, failed_items: failed }
}

export async function createShopLocation(scope: Scope, seller: Seller, body: unknown) {
  const input = readLocationInput(body)
  if (!input.ok) return refuse(422, input.message)
  const market = requireSellerOperatingMarket(seller)
  const channels = resolveChannelIdsForMarket(market, process.env)
  const shared = await resolveStockLocationId(scope, market)
  if (!shared || !channels.marketplace_channel_id || !channels.operating_channel_id) {
    return refuse(503, 'Las ubicaciones no están disponibles por ahora. Intenta más tarde.')
  }
  const { name, address = '', city, province, postal_code } = input.value

  return scope.resolve(Modules.LOCKING).execute(`shop-locations:${seller.id}`, async () => {
    const own = await listShopLocations(scope, seller.id)
    if (own.length >= MAX_LOCATIONS) return refuse(422, `Puedes tener hasta ${MAX_LOCATIONS} ubicaciones.`)
    if (own.some((l) => l.name.toLowerCase() === name!.toLowerCase())) return refuse(409, 'Ya tienes una ubicación con ese nombre.')

    const { result } = await createStockLocationsWorkflow(scope as any).run({
      input: { locations: [{ name: name!, address: { address_1: address, city, province, postal_code, country_code: MARKETS[market].country_code } as any }] },
    })
    const id = result[0].id
    // Channels first, shop last: a location the shop can see is always one that can sell.
    for (const channel of new Set([channels.marketplace_channel_id!, channels.operating_channel_id!])) {
      await ensureSalesChannelLocationLink(scope, channel, id)
    }
    await scope.resolve(ContainerRegistrationKeys.LINK).create({
      [SELLER_MODULE]: { seller_id: seller.id },
      [Modules.STOCK_LOCATION]: { stock_location_id: id },
    })
    const stock = own.length === 0 ? await moveSharedStock(scope, seller.id, shared, id) : null
    return { ok: true as const, location: (await listShopLocations(scope, seller.id)).find((l) => l.id === id)!, stock }
  }, { timeout: 60 })
}

export async function updateShopLocation(scope: Scope, seller: Seller, id: string, body: unknown) {
  const input = readLocationInput(body, true)
  if (!input.ok) return refuse(422, input.message)
  const own = await listShopLocations(scope, seller.id)
  const current = own.find((l) => l.id === id)
  if (!current) return refuse(404, 'No encontramos esa ubicación en tu tienda.')
  const next = { ...current, ...input.value }
  if (own.some((l) => l.id !== id && l.name.toLowerCase() === next.name.toLowerCase())) return refuse(409, 'Ya tienes una ubicación con ese nombre.')
  await updateStockLocationsWorkflow(scope as any).run({
    input: {
      selector: { id },
      update: {
        name: next.name,
        address: {
          address_1: next.address ?? '', city: next.city ?? undefined, province: next.province ?? undefined, postal_code: next.postal_code ?? undefined,
          country_code: MARKETS[requireSellerOperatingMarket(seller)].country_code,
        } as any,
      },
    },
  })
  return { ok: true as const, location: next }
}

async function readOwnVariants(scope: Scope, sellerId: string, productId: string): Promise<any[] | null> {
  if (!(await resolveSellerProductIds(scope as never, sellerId)).has(productId)) return null
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: 'product',
    fields: ['id', 'variants.id', 'variants.title', 'variants.sku', 'variants.manage_inventory', 'variants.inventory_items.inventory_item_id'],
    filters: { id: productId },
  })
  return ((data?.[0] as any)?.variants ?? []) as any[]
}

/** One product's count in every place. The shared location appears only while it still holds units of this product. */
export async function readProductStock(scope: Scope, seller: Seller, productId: string) {
  const variants = await readOwnVariants(scope, seller.id, productId)
  if (!variants) return refuse(404, 'No encontramos ese producto en tu tienda.')
  const own = await listShopLocations(scope, seller.id)
  const rows = await Promise.all(variants.map(async (v) => {
    const item = v.inventory_items?.[0]?.inventory_item_id
    const levels = v.manage_inventory && item ? await readStockLevels(scope, item) : []
    const at = new Map(levels.map((l) => [l.location_id, l]))
    const places = [
      ...own.map((l) => ({ location_id: l.id, name: l.name })),
      ...levels.filter((l) => !own.some((o) => o.id === l.location_id) && (!own.length || l.stocked !== 0 || l.reserved !== 0))
        .map((l) => ({ location_id: l.location_id, name: 'Ubicación general' })),
    ]
    return {
      variant_id: v.id,
      title: v.title ?? null,
      sku: v.sku ?? null,
      tracked: v.manage_inventory === true,
      total: v.manage_inventory ? levels.reduce((sum, l) => sum + availableAt(l), 0) : null,
      locations: v.manage_inventory
        ? places.map((p) => {
            const level = at.get(p.location_id)
            return { ...p, available: level ? availableAt(level) : 0, reserved: level?.reserved ?? 0 }
          })
        : [],
    }
  }))
  return { ok: true as const, product_id: productId, variants: rows }
}

/** Set how many units of one variant are for sale at one place. */
export async function setProductStock(scope: Scope, seller: Seller, productId: string, body: unknown) {
  const { variant_id, location_id, quantity: raw } = (body ?? {}) as { variant_id?: string; location_id?: string; quantity?: unknown }
  const quantity = readQuantity(raw)
  if (quantity === null) return refuse(422, 'La cantidad debe ser un número entero, de 0 en adelante.')
  const variants = await readOwnVariants(scope, seller.id, productId)
  if (!variants) return refuse(404, 'No encontramos ese producto en tu tienda.')
  const variant = variant_id ? variants.find((v) => v.id === variant_id) : variants.length === 1 ? variants[0] : undefined
  if (!variant) return refuse(422, 'Indica qué variante del producto quieres cambiar.')
  if (!variant.manage_inventory) return refuse(422, 'Este producto no lleva inventario. Ponle primero una cantidad disponible.')
  const item = await getVariantInventoryItemId(scope, variant.id)
  if (!item) return refuse(422, 'Este producto no lleva inventario. Ponle primero una cantidad disponible.')

  const own = await listOwnLocationIds(scope, seller.id)
  // The shared location can be corrected too, but only where this product already has a count.
  const allowed = new Set([...own, ...(await readStockLevels(scope, item)).map((l) => l.location_id)])
  if (!location_id || !allowed.has(location_id)) return refuse(404, 'No encontramos esa ubicación en tu tienda.')

  await scope.resolve(Modules.LOCKING).execute([item], () => setLocationAvailable(scope, item, location_id, quantity), { timeout: 30 })
  await pushProductStockToMl(scope, productId)
  return readProductStock(scope, seller, productId)
}
