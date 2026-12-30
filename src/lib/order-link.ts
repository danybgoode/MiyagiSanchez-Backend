import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * The private link to ONE order, for a buyer who has no account.
 *
 * The key is an HMAC of the order id, so there is nothing to store and both services can make the same one. It opens
 * that order and nothing else: not the buyer's other orders, not their customer record. It does not expire, because the
 * confirmation email must still open the order when a return is asked for weeks later.
 *
 * 🚨 Keyed by the Clerk secret, not MEDUSA_INTERNAL_SECRET: links are public, and a short secret behind a public
 * signature can be guessed offline. The storefront's lib/order-link.ts must derive the same bytes; the fixed example in
 * both specs is what holds them together.
 */
export const ORDER_KEY_HEADER = 'x-order-key'

export function orderKey(orderId: string, secret: string | undefined): string | null {
  if (!secret || !orderId) return null
  const key = createHmac('sha256', secret).update('order-link:v1').digest()
  return createHmac('sha256', key).update(orderId).digest('base64url')
}

export function orderKeyMatches(orderId: string, given: unknown, secret: string | undefined): boolean {
  const expected = orderKey(orderId, secret)
  if (!expected || typeof given !== 'string' || !given) return false
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(given, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
