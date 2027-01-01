/**
 * Internal service route — property ads on Mercado Libre for a real estate agency's shop (epic real-estate-agency, D11).
 *
 *   POST /internal/ml/classifieds   { seller_slug, action, ad?, item_id?, status?, from?, to? }
 *     action: connection | publish | update | status | read | leads | packs
 *
 * Auth: x-internal-secret must match MEDUSA_INTERNAL_SECRET. The seller's token is materialised only here and in the
 * module, and never returned. The caller (the storefront) has already proven who owns `seller_slug`.
 */
import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { timingSafeEqual } from 'node:crypto'
import { SELLER_MODULE } from '../../../../modules/seller'
import SellerModuleService from '../../../../modules/seller/service'
import { MERCADOLIBRE_MODULE } from '../../../../modules/mercadolibre'
import MercadolibreModuleService from '../../../../modules/mercadolibre/service'
import { deriveConnectionHealth } from '../../../../modules/mercadolibre/_utils'
import { ClassifiedError, classifieds, parseClassified } from '../../../../modules/mercadolibre/classifieds'

function authorized(req: MedusaRequest): boolean {
  const expected = Buffer.from(process.env.MEDUSA_INTERNAL_SECRET ?? ''), got = Buffer.from(String(req.headers['x-internal-secret'] ?? ''))
  return expected.length > 0 && expected.length === got.length && timingSafeEqual(expected, got)
}

const ACTIONS = new Set(['connection', 'publish', 'update', 'status', 'read', 'leads', 'packs'])

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!authorized(req)) return res.status(401).json({ message: 'Unauthorized' })
  const body = (req.body ?? {}) as Record<string, unknown>
  if (typeof body.seller_slug !== 'string' || !body.seller_slug) return res.status(400).json({ message: 'seller_slug required' })
  if (!ACTIONS.has(String(body.action))) return res.status(400).json({ message: 'unknown action' })

  const sellers: SellerModuleService = req.scope.resolve(SELLER_MODULE)
  const [seller] = await sellers.listSellers({ slug: body.seller_slug } as never, { take: 1 })
  if (!seller) return res.status(404).json({ message: 'Seller not found' })

  const ml: MercadolibreModuleService = req.scope.resolve(MERCADOLIBRE_MODULE)
  try {
    const connection = await ml.getConnection(seller.id)
    if (body.action === 'connection') return res.json({ connected: ['connected', 'stale', 'expired'].includes(deriveConnectionHealth(connection).state), nickname: connection?.ml_nickname ?? null })
    const ad = body.action === 'publish' || body.action === 'update' ? parseClassified(body.ad) : null // refused before any token is touched
    const mlUser = String(connection?.ml_user_id ?? '')
    const api = classifieds(await ml.getAccessTokenForSeller(seller.id))
    switch (body.action) {
      case 'publish': return res.json(await api.publish(ad!))
      case 'update': return res.json(await api.update(body.item_id, ad!))
      case 'status': return res.json(await api.setStatus(body.item_id, body.status))
      case 'read': return res.json(await api.read(body.item_id, mlUser))
      case 'leads': return res.json(await api.leads(mlUser, String(body.from), String(body.to)))
      case 'packs': return res.json({ packs: await api.packs(mlUser) })
    }
  } catch (e) {
    const err = e as ClassifiedError & { code?: string }
    if (err.code === 'ML_REAUTH_REQUIRED' || err.code === 'ML_NOT_CONNECTED') return res.status(409).json({ message: err.message, code: err.code })
    if (e instanceof ClassifiedError) return res.status(err.status === 422 && err.code === 'INVALID_AD' ? 422 : 502).json({ message: err.message, code: err.code })
    console.error('[ml/classifieds]', body.action, err.message)
    return res.status(502).json({ message: 'Mercado Libre did not answer', code: 'ML_UNAVAILABLE' })
  }
}
