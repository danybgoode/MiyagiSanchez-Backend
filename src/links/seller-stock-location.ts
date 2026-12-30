import { defineLink } from '@medusajs/framework/utils'
import SellerModule from '../modules/seller'
import StockLocationModule from '@medusajs/medusa/stock-location'

// The places a shop keeps its own stock (a physical shop, a warehouse).
// A shop with none uses its market's shared location, as every shop did before.
export default defineLink(
  SellerModule.linkable.seller,
  {
    linkable: StockLocationModule.linkable.stockLocation,
    isList: true,
  }
)
