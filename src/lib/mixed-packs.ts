/**
 * Mixed packs: pieces of different products and sizes count TOGETHER toward a quantity price.
 *
 * Medusa resolves a quantity price per cart line, so twelve pairs in twelve prints were twelve lines of
 * one and never reached the dozen price. A seller names a group («Calcetines») on each product that may
 * be mixed (`product.metadata.mix_group`). The pieces of a group are added up, and that total picks the
 * tier in EACH product's own ladder: prices stay in Medusa, on the product, and nowhere else. A cart line
 * is still one real variant, so stock per size and print is untouched.
 *
 * Pure. start-checkout is the authority; the storefront mirrors this only to show a price beforehand.
 */
export interface MixTier { min_quantity: number; max_quantity: number | null; amount: number }
export interface MixLine {
  id: string
  quantity: number
  unit_price: number
  /** From `mixGroupOf(product.metadata)`; null when this product is sold on its own. */
  group: string | null
  tiers: MixTier[]
}
export interface MixPrice { id: string; unit_price: number; group: string; pieces: number }

export const MAX_MIX_GROUP_LENGTH = 40

/** The name as buyers read it, or null when it is not a usable name. */
export function cleanMixGroupName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_MIX_GROUP_LENGTH).trim() || null
}

/** Two products mix when their names match whatever the capitals or accents: «Calcetín» = «calcetin». */
export function mixGroupKey(raw: unknown): string | null {
  const name = cleanMixGroupName(raw)
  return name ? name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : null
}

export function mixGroupOf(metadata: unknown): string | null {
  return mixGroupKey((metadata as { mix_group?: unknown } | null | undefined)?.mix_group)
}

export function tierFor(tiers: MixTier[], quantity: number): MixTier | null {
  return tiers.find((t) => quantity >= t.min_quantity && (t.max_quantity === null || quantity <= t.max_quantity)) ?? null
}

/**
 * The price of every line that belongs to a group. Never above what the line already costs: a mix is a
 * better price or the same price, so a sale price or an odd ladder can not make adding a pair cost more.
 */
export function priceMixedLines(lines: MixLine[]): MixPrice[] {
  const pieces = new Map<string, number>()
  for (const line of lines) if (line.group) pieces.set(line.group, (pieces.get(line.group) ?? 0) + line.quantity)
  return lines.flatMap((line) => {
    if (!line.group) return []
    const total = pieces.get(line.group)!
    const tier = tierFor(line.tiers, total)
    return [{ id: line.id, group: line.group, pieces: total, unit_price: tier ? Math.min(tier.amount, line.unit_price) : line.unit_price }]
  })
}
