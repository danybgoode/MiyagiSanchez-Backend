/**
 * GET /store/customers/me/orders/:id
 *
 * Full detail for ONE Medusa order belonging to the authenticated buyer
 * or opened with the order's private key. Powers the buyer
 * order-detail page /account/orders/[id] for Medusa-backed orders.
 *
 * Auth: the order's buyer (see _utils/buyer-order.ts).
 * Response: { order: NormalizedOrder } — same shape as the list endpoint, so
 * the existing OrderTrackingClient renders it unchanged.
 */

import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { normalizeMedusaOrder } from '../../../../sellers/me/orders/route'
import { resolveBuyerOrder } from '../../../../_utils/buyer-order'

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { order, code } = await resolveBuyerOrder(req, [
    'status', 'payment_status', 'fulfillment_status', 'total', 'subtotal', 'currency_code',
    'created_at', 'updated_at', 'items.*', 'shipping_address.*', 'fulfillments.*',
  ])
  if (!order) return res.status(code).json({ message: code === 401 ? 'Unauthorized' : 'Order not found' })

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  // ── Enrich the seller from the first item's product → seller link ─────────
  //
  // `seller.clerk_user_id` is read here, not just the name, because this route is
  // what the storefront's `resolveSellerForOrder` calls before notifying a seller
  // that their buyer reported a payment. Omitting it made that lookup return null
  // and the seller was never told a sale had happened (2026-08-15).
  let sellerId = ''
  let sellerName = ''
  let sellerClerkUserId: string | null = null
  const firstProductId = ((order.items as any[]) ?? [])[0]?.product_id as string | undefined
  if (firstProductId) {
    try {
      const { data } = await query.graph({
        entity: 'product',
        fields: ['id', 'seller.id', 'seller.name', 'seller.clerk_user_id'],
        filters: { id: firstProductId },
      })
      const seller = (data?.[0] as any)?.seller
      sellerId = seller?.id ?? ''
      sellerName = seller?.name ?? ''
      // An unclaimed (supply-imported) shop genuinely has no Clerk owner. Keep that
      // as null rather than '' — "nobody to notify" is a fact, not an empty string.
      sellerClerkUserId = typeof seller?.clerk_user_id === 'string' && seller.clerk_user_id
        ? seller.clerk_user_id
        : null
    } catch { /* seller enrichment is best-effort */ }
  }

  // Seller-only fields never reach the buyer (in-person oversell shortfalls; verifier, PR 460).
  const { in_person_oversold: _sellerOnly, ...forBuyer } = normalizeMedusaOrder(order, sellerId, sellerName, sellerClerkUserId)
  return res.json({ order: forBuyer })
}
