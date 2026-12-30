/**
 * stock-plan — which location a stock change touches. PURE: no Medusa, no I/O.
 *
 * Medusa picks the location of an ONLINE sale by itself (the first linked location that can cover the line). These
 * decide everything else: what a seller types as a product's total, a Mercado Libre sale, and where an order ships from.
 */

export type StockLevel = { location_id: string; stocked: number; reserved: number }
export type LocationAmount = { location_id: string; quantity: number }

/** Below zero when back orders are reserved past the stock. A corrupt negative count reads as zero. */
export const availableAt = (level: StockLevel): number => Math.max(0, level.stocked) - Math.max(0, level.reserved)

const whole = (n: number): number => Math.max(0, Math.floor(Number.isFinite(n) ? n : 0))

/** Main location first, then a stable order, so the same input always gives the same plan. */
function ordered(levels: readonly StockLevel[], primaryId: string): StockLevel[] {
  return [...levels].sort((a, b) =>
    Number(b.location_id === primaryId) - Number(a.location_id === primaryId) || a.location_id.localeCompare(b.location_id))
}

/**
 * A seller types one number, the product's total. More goes to the main location; less is taken from the main location
 * first and then from the others. With a single location this is exactly "set that location".
 * Returns only the locations that change, with their new available quantity.
 */
export function planTotal(levels: readonly StockLevel[], total: number, primaryId: string): LocationAmount[] {
  const rows = ordered(levels, primaryId)
  if (!rows.some((l) => l.location_id === primaryId)) rows.unshift({ location_id: primaryId, stocked: 0, reserved: 0 })
  const now = rows.map(availableAt)
  const next = [...now]
  const change = whole(total) - now.reduce((a, b) => a + b, 0)
  if (change > 0) next[0] += change
  let left = Math.max(0, -change)
  for (let i = 0; i < next.length && left > 0; i++) {
    const take = Math.min(Math.max(0, next[i]), left)
    next[i] -= take
    left -= take
  }
  return rows
    .map((l, i) => ({ location_id: l.location_id, quantity: next[i] }))
    .filter((a, i) => a.quantity !== now[i])
}

/** The one location to take a whole sale from: one that covers it, else the one with most. `null` = no levels. */
export function pickSaleLocation(levels: readonly StockLevel[], quantity: number, primaryId = ''): string | null {
  const rows = ordered(levels, primaryId)
  const covers = rows.find((l) => availableAt(l) >= quantity)
  if (covers) return covers.location_id
  return rows.reduce<StockLevel | null>((best, l) => (!best || availableAt(l) > availableAt(best) ? l : best), null)?.location_id ?? null
}

/** Units to take from each location for a sale made elsewhere (Mercado Libre). Never takes more than is available. */
export function planTake(levels: readonly StockLevel[], quantity: number, primaryId = ''): LocationAmount[] {
  const first = pickSaleLocation(levels, quantity, primaryId)
  if (!first) return []
  let left = whole(quantity)
  const plan: LocationAmount[] = []
  for (const l of ordered(levels, first)) {
    const take = Math.min(whole(availableAt(l)), left)
    if (take > 0) plan.push({ location_id: l.location_id, quantity: take })
    left -= take
  }
  return plan
}

/**
 * Where an order ships from: where its units were reserved. Medusa takes the units from whatever location it is given,
 * so naming any other place takes stock from the wrong shelf. Several places, or none ⇒ `undefined`, and Medusa then
 * follows each reservation by itself.
 */
export function fulfillmentLocation(reservations: ReadonlyArray<{ location_id?: string | null }>): string | undefined {
  const ids = new Set(reservations.map((r) => r.location_id).filter((id): id is string => !!id))
  return ids.size === 1 ? [...ids][0] : undefined
}

export type LocationInput = { name: string; address: string; city: string; province: string; postal_code: string }

/** Trims and checks a location. `partial` for an edit, where a missing field means "leave it". */
export function readLocationInput(
  body: unknown,
  partial = false,
): { ok: true; value: Partial<LocationInput> } | { ok: false; message: string } {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const value: Partial<LocationInput> = {}
  for (const [key, max] of [['name', 80], ['address', 200], ['city', 80], ['province', 80], ['postal_code', 12]] as const) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== 'string') return { ok: false, message: `El campo ${key} debe ser texto.` }
    value[key] = (raw[key] as string).trim().slice(0, max)
  }
  if ((!partial || raw.name !== undefined) && !value.name) return { ok: false, message: 'Escribe el nombre de la ubicación.' }
  if ((!partial || raw.address !== undefined) && !value.address) return { ok: false, message: 'Escribe la dirección de la ubicación.' }
  return { ok: true, value }
}

/** A counted quantity: a whole number from 0 up. Anything else is refused, never rounded into a different count. */
export function readQuantity(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : null
}
