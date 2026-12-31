import { cleanMixGroupName } from '../../../lib/mixed-packs'

export interface PriceGridTier {
  min_quantity: number
  max_quantity: number | null
  amount: number
}

export interface PriceGridVariant {
  id: string
  options: Record<string, string>
  manage_inventory: boolean
  /** Pieces a buyer can take now; null when there is no limit (untracked, or made to order). */
  available: number | null
  tiers: PriceGridTier[]
}

export interface PriceGridResponse {
  product_id: string
  /** Products that share this name count together toward a quantity price (lib/mixed-packs.ts). */
  mix_group: string | null
  variants: PriceGridVariant[]
}

/** The query fields `buildPriceGrid` reads: one list, so a route can not forget the stock ones. */
export const PRICE_GRID_FIELDS = [
  'variants.id', 'variants.manage_inventory', 'variants.allow_backorder', 'variants.metadata',
  'variants.options.value', 'variants.options.option.title',
  'variants.prices.amount', 'variants.prices.currency_code',
  'variants.prices.min_quantity', 'variants.prices.max_quantity',
  'variants.inventory_items.inventory.location_levels.stocked_quantity',
  'variants.inventory_items.inventory.location_levels.reserved_quantity',
] as const

function availableOf(variant: any): number | null {
  if (!variant?.manage_inventory || variant.allow_backorder) return null
  const levels = ((variant.inventory_items ?? []) as any[]).flatMap((i) => i?.inventory?.location_levels ?? [])
  return Math.max(0, levels.reduce((sum: number, l: any) => sum + Number(l?.stocked_quantity ?? 0) - Number(l?.reserved_quantity ?? 0), 0))
}

/** Project Medusa-native price rows into one market's currency, never a global default. */
export function buildPriceGrid(product: any, currencyCode: string): PriceGridResponse {
  const variants: PriceGridVariant[] = ((product.variants ?? []) as any[])
    .filter((variant) => variant?.metadata?.disabled !== true)
    .map((variant) => {
      const options: Record<string, string> = {}
      for (const value of (variant.options ?? []) as Array<{ value?: string; option?: { title?: string } }>) {
        if (value?.option?.title && value.value != null) options[value.option.title] = value.value
      }
      const tiers = ((variant.prices ?? []) as any[])
        .filter((price) => price.currency_code === currencyCode)
        .map((price) => ({
          min_quantity: price.min_quantity ?? 1,
          max_quantity: price.max_quantity ?? null,
          amount: price.amount,
        }))
        .sort((a, b) => a.min_quantity - b.min_quantity)
      return { id: variant.id, options, manage_inventory: !!variant.manage_inventory, available: availableOf(variant), tiers }
    })
  return { product_id: product.id, mix_group: cleanMixGroupName(product.metadata?.mix_group), variants }
}
