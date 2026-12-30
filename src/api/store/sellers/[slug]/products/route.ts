import { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { SELLER_MODULE } from '../../../../../modules/seller'
import SellerModuleService from '../../../../../modules/seller/service'
import { isHiddenCatalogProduct } from '../../../_utils/support'
import { stripPrivateVariantMetadata, toSellerShape } from '../../../_utils/listing'
import { requireSellerOperatingMarket } from '../../../../../lib/seller-market'
import { resolveSellerProductIds } from '../../../_utils/seller-catalog-query'
import { sellerRowEnforcement } from '../../../../../lib/seller-status'

// GET /store/sellers/:slug/products — all active products for a seller storefront
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const sellerService: SellerModuleService = req.scope.resolve(SELLER_MODULE)
  const { slug } = req.params

  const [seller] = await sellerService.listSellers({ slug })
  const visibility = sellerRowEnforcement(seller)
  if (!seller || !visibility.present || !visibility.admits) {
    return res.status(404).json({ message: `Seller '${slug}' not found` })
  }
  let market
  try {
    market = requireSellerOperatingMarket(seller)
  } catch (e) {
    return res.status(422).json({ message: (e as Error).message })
  }
  const publicSeller = toSellerShape(seller)

  // Use the remote query to join seller → products via the link table
  const remoteQuery = req.scope.resolve('remoteQuery')

  const limit = Math.min(parseInt(req.query.limit as string ?? '20'), 50)
  const offset = parseInt(req.query.offset as string ?? '0')

  const linkedIdSet = await resolveSellerProductIds(req.scope, seller.id)
  const linkedIds = [...linkedIdSet]

  if (linkedIds.length === 0) {
    return res.json({
      seller: publicSeller,
      products: [],
      market_code: market,
      count: 0,
      limit,
      offset,
    })
  }

  const { data: allProducts } = await remoteQuery.graph({
    entity: 'product',
    fields: [
      'id', 'title', 'description', 'status', 'metadata', 'created_at',
      'variants.*', 'variants.prices.*',
      'variants.inventory_items.inventory.location_levels.stocked_quantity',
      'variants.inventory_items.inventory.location_levels.reserved_quantity',
      'images.*',
      'categories.*',
      'type.*',
      'tags.*',
    ],
    // This shop's products only. It used to read every published product on the platform (up to 2000, with prices,
    // photos and stock) to show one shop, so shop pages took 1 to 4.5 s to answer and got slower with every new listing
    // anywhere (audit, 2026-12-30).
    filters: { id: linkedIds, status: 'published' },
    pagination: { take: linkedIds.length, skip: 0 },
  })

  const matchedProducts = (allProducts ?? [])
    .filter((product: { id: string }) => linkedIdSet.has(product.id))
    .filter((product: { metadata?: unknown }) => !isHiddenCatalogProduct(product.metadata))
    .sort((a: { created_at?: string | Date }, b: { created_at?: string | Date }) =>
      new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
    )
  // This route returns RAW product rows (incl. variant metadata — the
  // storefront filters on `disabled`), so seller-private keys must be
  // scrubbed here: without this, a public read leaks the seller's COGS
  // (`unit_cost_cents`) to anyone with the publishable key (profit-analyzer
  // S1 — pre-merge reviewer catch).
  const products = matchedProducts
    .slice(offset, offset + limit)
    .map(stripPrivateVariantMetadata)

  res.json({
    seller: publicSeller,
    products,
    market_code: market,
    count: matchedProducts.length,
    limit,
    offset,
  })
}
