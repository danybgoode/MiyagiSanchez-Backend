/**
 * What gets weighed for a shipping quote. The quote used to count one piece per product whatever the
 * quantity, and one parcel per product: twelve pairs in twelve prints would have been quoted as twelve
 * boxes, and twelve of the same pair as the weight of one.
 *
 * Products of one mix group travel together in one parcel. Any other product keeps its own parcel, now
 * with the weight of all its pieces.
 */
export interface ParcelLine { title: string; quantity: number; weightGrams: number; valueCents: number; group: string | null }
export interface Parcel { title: string; weightGrams: number; valueCents: number; pieces: number; mixed: boolean; pieceGrams: number }

export function planParcels(lines: ParcelLine[]): Parcel[] {
  const parcels = new Map<string, Parcel>()
  lines.forEach((line, i) => {
    const key = line.group ? `g:${line.group}` : `p:${i}`
    const p = parcels.get(key) ?? { title: line.title, weightGrams: 0, valueCents: 0, pieces: 0, mixed: !!line.group, pieceGrams: line.weightGrams }
    p.weightGrams += line.weightGrams * line.quantity
    p.valueCents += line.valueCents * line.quantity
    p.pieces += line.quantity
    parcels.set(key, p)
  })
  return [...parcels.values()]
}

/** The shop's usual box, grown in proportion when the parcel weighs more than that box is meant for. */
export function boxFor(box: { length: number; width: number; height: number }, parcelGrams: number, usualGrams: number) {
  const grow = Math.cbrt(Math.max(1, parcelGrams / Math.max(1, usualGrams)))
  const side = (cm: number) => Math.max(1, Math.ceil(Number((cm * grow).toFixed(4))))
  return { length: side(box.length), width: side(box.width), height: side(box.height) }
}

/** `{ product_id: pieces }` from a request body; anything unusable counts as one piece. */
export function piecesPerProduct(productIds: string[], raw: unknown): Map<string, number> {
  const given = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  return new Map(productIds.map((id) => {
    const n = Object.prototype.hasOwnProperty.call(given, id) ? Number(given[id]) : 1
    return [id, Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1]
  }))
}
