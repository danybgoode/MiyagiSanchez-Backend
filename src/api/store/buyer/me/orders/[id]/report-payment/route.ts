/**
 * POST /store/buyer/me/orders/:id/report-payment
 *
 * Buyer presses "Ya hice el pago" on a manual (SPEI/cash/DiMo) order. Durably
 * records `buyer_reported_paid` (+ timestamp) on the order metadata so the state
 * survives reload and both sides (and agents) read it — the seller's
 * "Confirmar pago recibido" remains the authoritative, capturing action.
 *
 * Mirrors the print `payment-reported` pattern (flag + timestamp on metadata) and
 * the seller `confirm-payment` write. Medusa-first: no Supabase, no new tables.
 *
 * Auth: the order's buyer (see _utils/buyer-order.ts).
 */

import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { Modules } from '@medusajs/framework/utils'
import { resolveBuyerOrder } from '../../../../../_utils/buyer-order'

const MANUAL_METHODS = ['manual', 'spei', 'cash', 'dimo']

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { id: orderId } = req.params
  const { order, code } = await resolveBuyerOrder(req, ['payment_status'])
  if (!order) return res.status(code).json({ message: code === 401 ? 'Unauthorized' : 'Order not found' })

  const meta = (order.metadata ?? {}) as Record<string, unknown>
  const paymentMethod = (meta.payment_method as string) ?? ''
  if (!MANUAL_METHODS.includes(paymentMethod)) {
    return res.status(422).json({ message: 'Este pedido no es de pago manual (SPEI/efectivo/DiMo).' })
  }

  const paymentStatus = (order.payment_status as string) ?? ''
  const alreadyConfirmed = meta.payment_received === true ||
    paymentStatus === 'captured' || paymentStatus === 'partially_captured'
  if (alreadyConfirmed) {
    return res.status(409).json({ message: 'El pago de este pedido ya fue confirmado.' })
  }

  // Idempotent: re-reporting just returns the existing timestamp.
  if (meta.buyer_reported_paid === true) {
    return res.json({ reported: true, buyer_reported_paid_at: (meta.buyer_reported_paid_at as string) ?? null })
  }

  const now = new Date().toISOString()
  const orderService: any = req.scope.resolve(Modules.ORDER)
  await orderService.updateOrders(orderId, {
    metadata: { ...meta, buyer_reported_paid: true, buyer_reported_paid_at: now },
  })

  return res.json({ reported: true, buyer_reported_paid_at: now })
}
