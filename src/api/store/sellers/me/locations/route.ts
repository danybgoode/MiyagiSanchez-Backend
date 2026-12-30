/**
 * GET  /store/sellers/me/locations — the shop's own stock locations, main one first
 * POST /store/sellers/me/locations — add one: { name, address, city?, province?, postal_code? }
 */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { requireOwnSeller } from '../../../_utils/clerk-auth'
import { createShopLocation, listShopLocations } from '../../../_utils/shop-locations'

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireOwnSeller(req, res)
  if (!seller) return
  res.json({ locations: await listShopLocations(req.scope, seller.id) })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireOwnSeller(req, res)
  if (!seller) return
  const result = await createShopLocation(req.scope, seller, req.body)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.status(201).json({ location: result.location, stock: result.stock })
}
