/**
 * What an order's metadata becomes when its buyer says "I received it".
 *
 * `fulfillment_state` must move too: it is what every page reads as the order's status. Without it the order stayed
 * "delivered" and the page asked the buyer to confirm again, only to be told it was already confirmed.
 */
export function buyerReceiptMetadata(meta: Record<string, unknown>, now: string): Record<string, unknown> {
  return {
    ...meta,
    delivery_confirmed_at: now,
    delivery_confirmed_by: 'buyer',
    fulfillment_state: 'completed',
    completed_at: now,
    ...(meta.escrow_mode ? { escrow_captured: true, escrow_captured_at: now } : {}),
  }
}
