/** PATCH /internal/seller-locations/:id — change a location's name or address. For the shop's agent; see `requireAgentSeller`. */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { requireAgentSeller } from '../../_utils/agent-seller'
import { updateShopLocation } from '../../../store/_utils/shop-locations'

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireAgentSeller(req, res)
  if (!seller) return
  const result = await updateShopLocation(req.scope, seller, req.params.id, req.body)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.json({ location: result.location })
}
