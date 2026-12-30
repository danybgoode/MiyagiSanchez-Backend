/**
 * GET  /internal/seller-locations — the shop's own stock locations, main one first
 * POST /internal/seller-locations — add one: { name, address, city?, province?, postal_code? }
 * For the shop's agent; see `requireAgentSeller`.
 */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { requireAgentSeller } from '../_utils/agent-seller'
import { createShopLocation, listShopLocations } from '../../store/_utils/shop-locations'

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireAgentSeller(req, res)
  if (!seller) return
  res.json({ locations: await listShopLocations(req.scope, seller.id) })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireAgentSeller(req, res)
  if (!seller) return
  const result = await createShopLocation(req.scope, seller, req.body)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.status(201).json({ location: result.location, stock: result.stock })
}
