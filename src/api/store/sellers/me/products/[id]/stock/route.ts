/**
 * GET  /store/sellers/me/products/:id/stock — units of each variant in each location
 * POST /store/sellers/me/products/:id/stock — set one count: { variant_id?, location_id, quantity }
 */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { requireOwnSeller } from '../../../../../_utils/clerk-auth'
import { readProductStock, setProductStock } from '../../../../../_utils/shop-locations'

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireOwnSeller(req, res)
  if (!seller) return
  const result = await readProductStock(req.scope, seller, req.params.id)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.json({ product_id: result.product_id, variants: result.variants })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireOwnSeller(req, res)
  if (!seller) return
  const result = await setProductStock(req.scope, seller, req.params.id, req.body)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.json({ product_id: result.product_id, variants: result.variants })
}
