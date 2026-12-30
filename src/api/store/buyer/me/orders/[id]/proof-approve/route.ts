/**
 * POST /store/buyer/me/orders/:id/proof-approve
 *
 * Buyer approves the seller's proof (custom-print-products epic, Sprint 4 ·
 * Story 4.1). Durably records `proof_approved` (+ timestamp) on the order
 * metadata so the state survives reload and both sides (and agents) read it.
 * Advisory only — this never gates shipping in v1, mirrors the buyer
 * `report-payment` pattern (flag + timestamp on metadata, no new table).
 *
 * Auth: the order's buyer (see _utils/buyer-order.ts).
 */

import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import { resolveBuyerOrder } from '../../../../../_utils/buyer-order'

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { id: orderId } = req.params
  const { order, code } = await resolveBuyerOrder(req, [])
  if (!order) return res.status(code).json({ message: code === 401 ? 'Unauthorized' : 'Order not found' })

  const meta = (order.metadata ?? {}) as Record<string, unknown>
  if (!meta.proof_sent) {
    return res.status(422).json({ message: 'No hay una prueba pendiente para este pedido.' })
  }

  // Idempotent: re-approving just returns the existing timestamp.
  if (meta.proof_approved === true) {
    return res.json({ approved: true, proof_approved_at: (meta.proof_approved_at as string) ?? null })
  }

  const now = new Date().toISOString()
  const orderService: any = req.scope.resolve(Modules.ORDER)
  await orderService.updateOrders(orderId, {
    metadata: { ...meta, proof_approved: true, proof_approved_at: now },
  })

  return res.json({ approved: true, proof_approved_at: now })
}
