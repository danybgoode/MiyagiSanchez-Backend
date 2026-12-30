import { checkoutChannel, readDays, saleChannelOf, summarizeSales, type SalesOrder } from '../sale-channel'

describe('where an order was sold', () => {
  it('takes our own servers’ word before any label', () => {
    expect(saleChannelOf({ source: 'in_person', channel: 'marketplace' })).toBe('in_person')
    expect(saleChannelOf({ source: 'mercadolibre' })).toBe('mercadolibre')
  })

  it('reads the checkout label, and says nothing when there is none or it is unknown', () => {
    expect(saleChannelOf({ channel: 'agent' })).toBe('agent')
    for (const m of [null, {}, { channel: 'tiktok' }, { channel: { a: 1 } }]) expect(saleChannelOf(m)).toBeNull()
  })

  it('a checkout cannot claim to be a counter or Mercado Libre sale', () => {
    for (const channel of ['in_person', 'payment_link', 'mercadolibre']) {
      expect(checkoutChannel({ channel })).toBeNull()
      expect(saleChannelOf({ channel })).toBeNull()
    }
  })

  it('the shop address the buyer came from wins over the page that charged them', () => {
    expect(checkoutChannel({ channel: 'marketplace', originDomain: 'boneteranacional.mx' })).toBe('custom_domain')
    expect(checkoutChannel({ channel: 'marketplace', originDomain: 'bonetera.miyagisanchez.com' })).toBe('subdomain')
    expect(checkoutChannel({ channel: 'marketplace', originDomain: 'notmiyagisanchez.com' })).toBe('custom_domain')
    expect(checkoutChannel({ channel: 'embed', originDomain: null })).toBe('embed')
  })
})

describe('sales summary', () => {
  const since = new Date('2026-12-01T00:00:00Z')
  const order = (over: Partial<SalesOrder> = {}): SalesOrder => ({
    channel: 'marketplace', currency: 'MXN', amount_cents: 100, status: 'paid', payment_captured: true, created_at: '2026-12-10T00:00:00Z', ...over,
  })

  it('adds paid orders per channel and never mixes currencies', () => {
    const { rows } = summarizeSales([order(), order({ amount_cents: 50 }), order({ currency: 'USD' }), order({ channel: null, amount_cents: 500 })], since)
    expect(rows).toEqual([
      { channel: null, currency: 'MXN', orders: 1, amount_cents: 500 },
      { channel: 'marketplace', currency: 'MXN', orders: 2, amount_cents: 150 },
      { channel: 'marketplace', currency: 'USD', orders: 1, amount_cents: 100 },
    ])
  })

  it('counts unpaid orders apart, and leaves out refunds, cancellations and older orders', () => {
    const got = summarizeSales([
      order({ payment_captured: false }), order({ status: 'refunded' }), order({ status: 'canceled' }), order({ status: 'cancelled', payment_captured: false }),
      order({ created_at: '2026-11-30T23:59:59Z' }), order({ created_at: null }),
    ], since)
    expect(got).toEqual({ rows: [], awaiting_payment: 1 })
  })

  it('reports 30 days unless a sensible number is asked for', () => {
    expect([undefined, 'x', '0', '-3', '7', '9999'].map(readDays)).toEqual([30, 30, 30, 30, 7, 365])
  })
})
