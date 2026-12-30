import { buyerReceiptMetadata } from '../buyer-receipt'
import { deriveOrderLifecycleStatus } from '../order-status-transition'
import { normalizeMedusaOrder } from '../../api/store/sellers/me/orders/route'

const NOW = '2026-12-30T12:00:00.000Z'

describe('a buyer confirms they received the order', () => {
  it('finishes a delivered order, and keeps the rest of its record', () => {
    const meta = buyerReceiptMetadata({ fulfillment_state: 'delivered', shipment: { carrier: 'dhl' } }, NOW)
    expect(deriveOrderLifecycleStatus({ payment_status: 'captured', metadata: meta })).toBe('completed')
    expect(meta).toMatchObject({ shipment: { carrier: 'dhl' }, delivery_confirmed_at: NOW, delivery_confirmed_by: 'buyer' })
    expect(meta).not.toHaveProperty('escrow_captured')
  })

  it('never hides an unpaid SPEI or cash order behind "completed"', () => {
    const meta = buyerReceiptMetadata({ payment_method: 'spei' }, NOW)
    expect(deriveOrderLifecycleStatus({ payment_status: 'authorized', metadata: meta })).toBe('pending_payment')
  })

  it('a held payment is marked released, and the order says so to both sides', () => {
    const order = (metadata: Record<string, unknown>) =>
      normalizeMedusaOrder({ id: 'order_1', payment_status: 'captured', metadata, items: [] } as never, 'sel_1', 'Tienda', null as never)
    expect(order({ escrow_mode: true })).toMatchObject({ escrow_mode: true, escrow_captured: false })
    expect(order(buyerReceiptMetadata({ escrow_mode: true }, NOW))).toMatchObject({ escrow_mode: true, escrow_captured: true, status: 'completed' })
    expect(order({})).toMatchObject({ escrow_mode: false, escrow_captured: false })
  })
})
