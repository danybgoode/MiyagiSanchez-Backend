import { mixGroupOf, priceMixedLines, type MixPrice } from '../../../lib/mixed-packs'
import { buildPriceGrid } from './price-grid'

type CartItem = { id: string; product_id?: string | null; variant_id?: string | null; quantity?: unknown; unit_price?: unknown; is_custom_price?: boolean | null }

/**
 * What each cart line costs once the pieces that can be mixed are added up. Read from the products as they
 * are now, never from the cart: a buyer can write a cart line's metadata, but not a product's price.
 *
 * `is_custom_price` is set by this server alone (no public cart route accepts a price). On such a line the
 * price on file is an earlier answer of this function, so it is no ceiling, and it is worked out again even
 * if the product has left its group since.
 */
export async function mixedPricesForCart(remoteQuery: any, items: CartItem[], currency: string): Promise<MixPrice[]> {
  const ids = [...new Set(items.map((i) => i.product_id).filter((x): x is string => !!x))]
  if (!ids.length) return []
  const { data } = await remoteQuery.graph({
    entity: 'product',
    fields: [
      'id', 'metadata', 'variants.id',
      'variants.prices.amount', 'variants.prices.currency_code', 'variants.prices.min_quantity', 'variants.prices.max_quantity',
    ],
    filters: { id: ids },
  })
  const products = new Map(((data ?? []) as any[]).map((p) => [p.id, { group: mixGroupOf(p.metadata), grid: buildPriceGrid(p, currency) }]))
  return priceMixedLines(items.map((item) => {
    const product = products.get(item.product_id as string)
    return {
      id: item.id,
      quantity: Number(item.quantity ?? 1),
      unit_price: item.is_custom_price ? Infinity : Number(item.unit_price ?? 0),
      group: product?.group ?? (item.is_custom_price ? `line:${item.id}` : null),
      tiers: product?.grid.variants.find((v) => v.id === item.variant_id)?.tiers ?? [],
    }
  })).filter((price) => Number.isFinite(price.unit_price))
}
