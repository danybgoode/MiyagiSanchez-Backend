/**
 * Paid sales of EVERY shop one person owns, per channel. The caller has proven who the person is.
 *
 * A shop whose orders could not be read comes back with `unavailable: true`, never as a shop that sold nothing.
 */
import { SELLER_MODULE } from '../../../modules/seller'
import { summarizeSales } from '../../../lib/sale-channel'
import { listOrdersForSeller, type SellerOrderTrace } from '../sellers/me/orders/route'
import { listOwnSellers } from './clerk-auth'

export async function summarizeOwnShops(scope: any, clerkUserId: string, days: number) {
  const since = new Date(Date.now() - days * 86_400_000)
  const own = await listOwnSellers(scope.resolve(SELLER_MODULE), clerkUserId)
  return Promise.all(own.map(async (s) => {
    const shop = { id: s.id, name: s.name, slug: s.slug }
    const trace: SellerOrderTrace = {}
    try {
      const orders = await listOrdersForSeller(scope, s.id, s.name, { trace })
      if (trace.seller_product_error || trace.order_query_error) return { ...shop, unavailable: true as const }
      return { ...shop, unavailable: false as const, ...summarizeSales(orders, since) }
    } catch (e) {
      console.error('[sales-summary] could not read the orders of shop', s.id, e)
      return { ...shop, unavailable: true as const }
    }
  }))
}
