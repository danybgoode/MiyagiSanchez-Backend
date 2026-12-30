import { MedusaRequest } from '@medusajs/framework/http'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { ORDER_KEY_HEADER, orderKeyMatches } from '../../../lib/order-link'
import { resolveBuyerCustomerIds } from './clerk-auth'

export type BuyerOrder = Record<string, any>
export type BuyerOrderResult =
  | { order: BuyerOrder; code: 200 }
  | { order: null; code: 401 | 404 }

/**
 * The order named in the URL, if this caller is its buyer. The ONE ownership rule for every `/store/buyer/me/orders/:id`
 * route: either the order's private key (a buyer with no account), or a verified account that owns it by customer or by
 * verified email.
 *
 * Three of those routes used to look the customer up by `external_id`, a column Medusa's customer table does not have,
 * so returns, pickup confirmations and "I received it" failed for every buyer (found 2026-12-30). Do not write a second
 * lookup in a route.
 *
 * Read through query.graph: retrieveOrder throws once an order has a shipping method.
 */
export async function resolveBuyerOrder(req: MedusaRequest, fields: string[]): Promise<BuyerOrderResult> {
  const orderId = req.params.id
  const byKey = orderKeyMatches(orderId, req.headers[ORDER_KEY_HEADER], process.env.CLERK_SECRET_KEY)
  const buyer = byKey ? null : await resolveBuyerCustomerIds(req)
  if (buyer && !buyer.clerkUserId) return { order: null, code: 401 }

  let order: BuyerOrder | undefined
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY) as any
    const { data } = await query.graph({
      entity: 'order',
      fields: [...new Set(['id', 'email', 'customer_id', 'metadata', ...fields])],
      filters: { id: orderId },
    })
    order = data?.[0]
  } catch (e) {
    console.error('[buyer-order] order read failed:', orderId, (e as Error).message)
  }
  if (!order) return { order: null, code: 404 }
  if (!buyer) return { order, code: 200 }

  const owns = (!!order.customer_id && buyer.customerIds.includes(order.customer_id))
    || (!!order.email && buyer.emails.includes(String(order.email).toLowerCase()))
  return owns ? { order, code: 200 } : { order: null, code: 404 }
}
