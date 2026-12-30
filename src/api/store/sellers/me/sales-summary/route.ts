/** GET /store/sellers/me/sales-summary?days=30 — paid sales of every shop this person owns, per channel. */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { extractClerkUserId } from '../../../_utils/clerk-auth'
import { summarizeOwnShops } from '../../../_utils/sales-summary'
import { readDays } from '../../../../../lib/sale-channel'

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const clerkUserId = extractClerkUserId(req)
  if (!clerkUserId) return res.status(401).json({ message: 'Authentication required' })
  const days = readDays(req.query.days)
  res.json({ days, shops: await summarizeOwnShops(req.scope, clerkUserId, days) })
}
