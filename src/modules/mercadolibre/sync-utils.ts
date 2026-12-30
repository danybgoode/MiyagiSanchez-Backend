/**
 * Mercado Libre module · Sprint 4 pure stock-sync helpers (the deterministic
 * backend gate — no DB, no network). The correctness core of the two-way stock
 * sync, built on the only model that is provably oversell-safe: **event/delta
 * application against a single source of truth (Medusa).**
 *
 * Why delta, not absolute-reconcile: comparing the two channels' absolute
 * available quantities cannot recover the truth when both sold independently
 * (baseline 5, ML sells 2 → 3, Miyagi sells 3 → 2; the true remaining is 0, but
 * `min(3,2)=2` — a 2-unit oversell). Instead each channel's **sale** is applied
 * to Medusa as a delta **exactly once** (idempotent per ML order id), and ML is
 * mirrored from Medusa. Applying the ML sale (−2) to a Medusa already at 2 yields
 * 0 — correct, and it composes with Medusa's own reservations.
 */

/** Clamp any quantity to a safe non-negative integer (the last line of defense). */
export function clampAvailable(n: number | null | undefined): number {
  if (n == null || !Number.isFinite(n)) return 0
  return Math.max(0, Math.trunc(n))
}

/**
 * Outbound idempotency (US-10): only mirror Medusa's available to ML when the
 * value changed since the last successful push. Pushing the current absolute
 * value means a burst collapses to the latest value and a retried trigger is a
 * no-op — so the same stock state is never written to ML twice.
 */
export function shouldPushStock(args: {
  currentAvailable: number
  lastPushedAvailable?: number | null
}): boolean {
  const cur = clampAvailable(args.currentAvailable)
  if (args.lastPushedAvailable == null) return true
  return cur !== clampAvailable(args.lastPushedAvailable)
}

/**
 * Only a **paid** ML order has consumed stock. Applying every order id (incl.
 * `payment_required` / `cancelled` / `invalid`) would wrongly, permanently reduce
 * Medusa inventory. A later `paid` notification for the same order applies then
 * (idempotent per order id). ML cancellation/refund restock is out of S4 scope.
 */
export function isSoldOrderStatus(status: string | null | undefined): boolean {
  return status === 'paid'
}

// ── Exactly-once sale application (US-0, ml-orders-native S1) ────────────────────
// The dedupe key is the ML **order id** — the natural exactly-once key for a sale.
// Supersedes the capped 500-entry ring that used to ride the linkage metadata (a
// ring evicts, so a very-delayed replay could theoretically outrun it) with a
// durable `ml_applied_order` DB row, `unique(link_id, ml_order_id)`. (Earlier
// drafts keyed on the notification `_id` and fell back to the `resource` path —
// unsafe: distinct sales of the same item share a resource and would be dropped
// as replays.)

export type AppliedOrderRow = { id: string; medusa_order_id: string | null } | null | undefined

export type ApplyDecision =
  | { kind: 'skip' } // a row exists AND already has a Medusa order (or the flag is off) — nothing left to do
  | { kind: 'apply'; materializeOrder: boolean } // fresh — stock decrement always runs; order creation only if the flag is on
  | { kind: 'retry-materialize'; appliedOrderId: string } // stock already applied, order still missing — retry ONLY materialization

/**
 * The exactly-once + "one inventory effect, flag on or off" decision (US-0/US-1).
 * A fresh order always gets the stock decrement; it additionally gets a Medusa
 * order only when `ordersEnabled` is true — so the inventory effect count never
 * depends on the flag, only the order-creation side effect does.
 *
 * An existing row with `medusa_order_id` already set is a genuine replay → skip,
 * unconditionally. An existing row with `medusa_order_id: null` means a PRIOR
 * apply decremented stock but materialization failed or wasn't requested at the
 * time (cross-review caught an earlier version of this function that treated
 * this case as a permanent skip — silently and permanently losing the order for
 * any sale whose first materialization attempt hit a transient failure, with no
 * recovery path). If the flag is on, retry ONLY materialization (never a second
 * decrement, since the stock effect already happened and is recorded); if the
 * flag is off, skip (today's behavior — nothing to materialize).
 */
export function decideMlOrderApply(existing: AppliedOrderRow, ordersEnabled: boolean): ApplyDecision {
  if (existing) {
    if (ordersEnabled && !existing.medusa_order_id) {
      return { kind: 'retry-materialize', appliedOrderId: existing.id }
    }
    return { kind: 'skip' }
  }
  return { kind: 'apply', materializeOrder: ordersEnabled }
}

/**
 * Classify a DB write error as a unique-constraint violation (Postgres code
 * `23505`, or MikroORM's own exception name) — the defense-in-depth path when two
 * writers race the insert despite the per-link lock (e.g. a lock-service outage).
 * A caller that sees this should treat the row as already-applied, not throw.
 *
 * NOTE on what this actually defends against: it prevents a duplicate `ml_applied_order`
 * ROW (and therefore a duplicate Medusa ORDER) if the insert races. It does NOT by
 * itself prevent a duplicate STOCK DECREMENT — that guarantee comes from the Redis
 * lock actually holding; if the lock service itself is down, two callers can both
 * read "no existing row" and both decrement before either inserts. This constraint
 * is the second layer, not a substitute for the lock.
 */
export function isUniqueViolationError(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code
  const name = (e as { name?: string } | null)?.name
  return code === '23505' || name === 'UniqueConstraintViolationException'
}

// ── ML → Medusa fulfillment-state mapping (US-2, ml-orders-native S1) ────────────
// Real ML status vocabularies (confirmed against Mercado Libre's public API docs):
// order.status ∈ {confirmed, payment_required, payment_in_process, partially_paid,
// paid, cancelled, invalid}; shipment.status ∈ {pending, handling, ready_to_ship,
// shipped, delivered, not_delivered, cancelled}. Only PAID orders' shipments are
// ever mapped — everything else is a deliberate no-op (never guess a transition
// on an unpaid/cancelled/unknown status).

export type MlFulfillmentTransition = 'shipped' | 'delivered'

/**
 * Map an ML order + shipment status pair to the Medusa fulfillment transition to
 * apply, or `null` for "no transition" (pre-payment states, `not_delivered`/
 * `cancelled`, or an unrecognized value — the caller logs the no-op rather than
 * guessing). Pure, no I/O.
 */
export function mapMlOrderStatusToFulfillment(
  orderStatus: string | null | undefined,
  shipmentStatus: string | null | undefined,
): MlFulfillmentTransition | null {
  if (orderStatus !== 'paid') return null
  if (shipmentStatus === 'delivered') return 'delivered'
  if (shipmentStatus === 'shipped') return 'shipped'
  return null
}

/** Real Medusa `FulfillmentStatus` values, ranked so a transition only ever moves forward. */
const FULFILLMENT_RANK: Record<string, number> = {
  not_fulfilled: 0,
  partially_fulfilled: 0,
  fulfilled: 0,
  partially_shipped: 1,
  shipped: 1,
  partially_delivered: 2,
  delivered: 2,
}

/**
 * Replay/out-of-order safety (US-2 acceptance: "replay changes nothing"): apply
 * `target` only if it's a strictly FORWARD move from the order's current
 * `fulfillment_status`. A stale "shipped" arriving after "delivered" was already
 * recorded, or the exact same status replaying, is a no-op — never regresses or
 * double-applies. A `canceled` order is terminal and never auto-advances,
 * regardless of target (checked explicitly, not via the rank table — a
 * cancellation isn't "behind" `not_fulfilled`, it's a different axis entirely).
 * An unrecognized current status is treated as rank 0 (the safe "not yet
 * fulfilled" assumption).
 */
export function shouldApplyFulfillmentTransition(
  currentFulfillmentStatus: string | null | undefined,
  target: MlFulfillmentTransition | null,
): boolean {
  if (!target) return false
  if (currentFulfillmentStatus === 'canceled') return false
  const currentRank = FULFILLMENT_RANK[currentFulfillmentStatus ?? ''] ?? 0
  return FULFILLMENT_RANK[target] > currentRank
}

// ── ML → Medusa cancel/refund mapping (US-4, ml-orders-native S2) ───────────────
// ML's own vocabulary only exposes a full order-level `cancelled` (see the
// vocabulary note above `mapMlOrderStatusToFulfillment`) — there is no distinct
// partial-refund/mediation status in the client today, so this only reacts to a
// full `cancelled` order.status, same "never guess" discipline as the fulfillment
// mapping. A true partial-refund signal is a fast-follow once the client fetches
// ML's mediations/claims surface (out of this sprint's scope, same shape as the
// still-open shipments-webhook gap above).

export type AppliedOrderCancelRow = {
  medusa_order_id: string | null
  cancelled_at: string | Date | null
  edge_logged_at: string | Date | null
  inventory_delta: number
} | null | undefined

export type CancelDecision =
  | { kind: 'skip' } // never materialized, already cancelled, or ML isn't reporting a cancel
  | { kind: 'restock-and-cancel'; restockQty: number } // the common case — not yet shipped
  | { kind: 'log-edge'; code: string } // ML cancelled AFTER Miyagi already shipped — never guessed, logged instead

/** True only for ML's unambiguous full-order cancellation. */
export function isMlCancelledStatus(mlOrderStatus: string | null | undefined): boolean {
  return mlOrderStatus === 'cancelled'
}

/**
 * Decide how (or whether) to reflect an ML cancellation/refund onto an
 * already-materialized Medusa order (US-4 acceptance: exactly-once restock,
 * replay-safe, never a crash on an edge state). `restockQty` is always the
 * row's own `inventory_delta` — what THIS decrement actually removed, not ML's
 * sold qty — so a restock can never put back more than was ever taken out (the
 * same asymmetric-safety reasoning as `planTake`).
 *
 * A row already fulfilled to `shipped` or beyond when ML reports a cancel is a
 * post-fulfillment return/mediation — genuinely different from a pre-ship
 * cancel (Miyagi already handed the item to a carrier) — so it's surfaced as a
 * logged note for manual review rather than auto-restocked/auto-cancelled.
 * `edge_logged_at` makes that log a ONE-TIME note, not a repeat every 30-minute reconcile pass
 * pass forever (cross-review catch: nothing about the order's ML/fulfillment
 * status changes on its own, so an unguarded log-edge would never stop firing).
 */
export function decideMlOrderCancel(
  applied: AppliedOrderCancelRow,
  mlOrderStatus: string | null | undefined,
  medusaFulfillmentStatus: string | null | undefined,
): CancelDecision {
  if (!applied || !applied.medusa_order_id) return { kind: 'skip' } // nothing materialized → nothing to cancel
  if (applied.cancelled_at || applied.edge_logged_at) return { kind: 'skip' } // already handled — replay is a no-op
  if (!isMlCancelledStatus(mlOrderStatus)) return { kind: 'skip' }

  const fulfillmentRank = FULFILLMENT_RANK[medusaFulfillmentStatus ?? ''] ?? 0
  if (fulfillmentRank >= 1) {
    return { kind: 'log-edge', code: 'ML_CANCEL_AFTER_FULFILLMENT' }
  }
  return { kind: 'restock-and-cancel', restockQty: Math.max(0, Math.trunc(applied.inventory_delta)) }
}
