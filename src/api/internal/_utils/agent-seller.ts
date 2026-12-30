import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { SELLER_MODULE } from '../../../modules/seller'
import type SellerModuleService from '../../../modules/seller/service'

/**
 * The shop an agent acts for, or `null` after answering. The website holds the shared secret and has already matched the
 * agent's token to its shop; it names that shop as `seller_slug` in the query (reads) or the body (writes).
 */
export async function requireAgentSeller(req: MedusaRequest, res: MedusaResponse) {
  const expected = process.env.MEDUSA_INTERNAL_SECRET
  if (!expected || req.headers['x-internal-secret'] !== expected) {
    res.status(401).json({ message: 'Unauthorized' })
    return null
  }
  const slug = req.method === 'GET' ? req.query?.seller_slug : (req.body as { seller_slug?: unknown } | undefined)?.seller_slug
  if (typeof slug !== 'string' || !slug) {
    res.status(400).json({ message: 'seller_slug required' })
    return null
  }
  const sellers: SellerModuleService = req.scope.resolve(SELLER_MODULE)
  const [seller] = await sellers.listSellers({ slug } as never, { take: 1 })
  if (!seller) res.status(404).json({ message: 'Seller not found' })
  return seller ?? null
}
