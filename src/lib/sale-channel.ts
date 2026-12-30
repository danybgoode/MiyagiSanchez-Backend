/**
 * Where an order was sold: the ONE list of channels, and how an order's records name one.
 *
 * Two facts, in this order: `metadata.source`, written by our own servers (Mercado Libre import, counter, payment
 * link), then `metadata.channel`, the label checkout stamps. The label comes from a client in the end, so it only ever
 * describes a sale: never use it to decide a price, a payment or a permission.
 */
import { orderSourceOf } from './profit-ledger'

/** Channels a checkout may name. The others come from `source` and cannot be claimed by a checkout. */
export const CHECKOUT_CHANNELS = ['marketplace', 'custom_domain', 'subdomain', 'embed', 'agent'] as const
export const SALE_CHANNELS = [...CHECKOUT_CHANNELS, 'in_person', 'payment_link', 'mercadolibre'] as const
export type SaleChannel = (typeof SALE_CHANNELS)[number]

const isCheckoutChannel = (v: unknown): v is SaleChannel => (CHECKOUT_CHANNELS as readonly unknown[]).includes(v)

/** The label to stamp at checkout. The shop's own address the buyer came from says more than the page that charged them. */
export function checkoutChannel(input: { channel?: unknown; originDomain?: string | null }): SaleChannel | null {
  if (input.originDomain) return /(^|\.)miyagisanchez\.com$/.test(input.originDomain) ? 'subdomain' : 'custom_domain'
  return isCheckoutChannel(input.channel) ? input.channel : null
}

/** null = the order does not say (every order before this was recorded). Never guessed as the marketplace. */
export function saleChannelOf(metadata: unknown): SaleChannel | null {
  const source = orderSourceOf(metadata)
  if (source !== 'native') return source
  const channel = (metadata as Record<string, unknown> | null | undefined)?.channel
  return isCheckoutChannel(channel) ? channel : null
}

export type SalesOrder = {
  channel: SaleChannel | null
  currency: string
  amount_cents: unknown
  status: string
  payment_captured: boolean
  created_at: unknown
}

export type SalesRow = { channel: SaleChannel | null; currency: string; orders: number; amount_cents: number }

/**
 * Paid sales since a moment, per channel and currency (two currencies are never added), biggest first. An order still
 * waiting for its money is counted apart; a cancelled or refunded one is not a sale.
 */
export function summarizeSales(orders: SalesOrder[], since: Date): { rows: SalesRow[]; awaiting_payment: number } {
  const rows = new Map<string, SalesRow>()
  let awaiting = 0
  for (const o of orders) {
    if (!(new Date(o.created_at as string).getTime() >= since.getTime())) continue
    if (o.status === 'cancelled' || o.status === 'canceled' || o.status === 'refunded') continue
    if (!o.payment_captured) { awaiting++; continue }
    const key = `${o.channel}|${o.currency}`
    const row = rows.get(key) ?? { channel: o.channel, currency: o.currency, orders: 0, amount_cents: 0 }
    row.orders++
    row.amount_cents += Number(o.amount_cents) || 0
    rows.set(key, row)
  }
  return { rows: [...rows.values()].sort((a, b) => b.amount_cents - a.amount_cents), awaiting_payment: awaiting }
}

/** Days to report: 1 to 365, 30 when not said or not a number. */
export function readDays(value: unknown): number {
  const n = Math.floor(Number(value))
  return n >= 1 ? Math.min(n, 365) : 30
}
