/** PATCH /store/sellers/me/locations/:id — change a location's name or address */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { requireOwnSeller } from '../../../../_utils/clerk-auth'
import { updateShopLocation } from '../../../../_utils/shop-locations'

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const seller = await requireOwnSeller(req, res)
  if (!seller) return
  const result = await updateShopLocation(req.scope, seller, req.params.id, req.body)
  if (!result.ok) return res.status(result.status).json({ message: result.message })
  res.json({ location: result.location })
}
