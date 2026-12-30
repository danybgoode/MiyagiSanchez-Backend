/**
 * GET  /internal/seller-products/:id/stock — units of each variant in each location
 * POST /internal/seller-products/:id/stock — set one count: { variant_id?, location_id, quantity }
 * For the shop's agent; see `requireAgentSeller`.
 */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { requireAgentSeller } from '../../../_utils/agent-seller'
import { readProductStock, setProductStock } from '../../../../store/_utils/shop-locations'

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireAgentSeller(req, res)
  if (!seller) return
  const result = await readProductStock(req.scope, seller, req.params.id)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.json({ product_id: result.product_id, variants: result.variants })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireAgentSeller(req, res)
  if (!seller) return
  const result = await setProductStock(req.scope, seller, req.params.id, req.body)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.json({ product_id: result.product_id, variants: result.variants })
}
