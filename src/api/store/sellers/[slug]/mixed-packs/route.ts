import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { SELLER_MODULE } from '../../../../../modules/seller'
import SellerModuleService from '../../../../../modules/seller/service'
import { MARKETS } from '../../../../../lib/markets'
import { requireSellerOperatingMarket } from '../../../../../lib/seller-market'
import { sellerRowEnforcement } from '../../../../../lib/seller-status'
import { mixGroupKey } from '../../../../../lib/mixed-packs'
import { buildPriceGrid, PRICE_GRID_FIELDS } from '../../../_utils/price-grid'
import { isHiddenCatalogProduct } from '../../../_utils/support'
import { resolveSellerProductIds } from '../../../_utils/seller-catalog-query'

/**
 * GET /store/sellers/:slug/mixed-packs — everything needed to build a mixed pack in one read: each group of
 * products a shop lets buyers mix, with every size, its stock and its quantity prices. Same visibility as the
 * owned-shop product page (ownership + published), so nothing hidden there appears here.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const sellerService: SellerModuleService = req.scope.resolve(SELLER_MODULE)
  const [seller] = await sellerService.listSellers({ slug: req.params.slug })
  const visibility = sellerRowEnforcement(seller)
  if (!seller || !visibility.present || !visibility.admits) return res.status(404).json({ message: 'Shop not found' })

  let market
  try {
    market = requireSellerOperatingMarket(seller)
  } catch (e) {
    return res.status(422).json({ message: (e as Error).message })
  }
  const currency = MARKETS[market].currency_code

  const owned = [...await resolveSellerProductIds(req.scope, seller.id)]
  const { data } = owned.length
    ? await req.scope.resolve('remoteQuery').graph({
        entity: 'product',
        fields: ['id', 'title', 'status', 'metadata', 'created_at', 'images.url', ...PRICE_GRID_FIELDS],
        filters: { id: owned, status: 'published' },
        pagination: { take: owned.length, order: { created_at: 'ASC' } },
      })
    : { data: [] }

  const groups = new Map<string, { key: string; name: string; products: unknown[] }>()
  for (const product of (data ?? []) as any[]) {
    const key = mixGroupKey(product?.metadata?.mix_group)
    if (!key || product.metadata?.is_print_placement || isHiddenCatalogProduct(product.metadata)) continue
    const grid = buildPriceGrid(product, currency)
    const variants = grid.variants.filter((v) => v.tiers.length > 0)
    if (!variants.length) continue
    const group = groups.get(key) ?? { key, name: grid.mix_group!, products: [] }
    group.products.push({ id: product.id, title: product.title, image: product.images?.[0]?.url ?? null, variants })
    groups.set(key, group)
  }

  return res.json({ groups: [...groups.values()], currency: currency.toUpperCase(), market_code: market, seller_id: seller.id })
}
