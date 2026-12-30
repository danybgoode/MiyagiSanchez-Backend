import { MERCADOLIBRE_MODULE } from '../modules/mercadolibre'
import type MercadolibreModuleService from '../modules/mercadolibre/service'
import { getProductAvailableQuantity } from '../api/store/_utils/inventory'
import { isEnabled } from './flags'

/**
 * After a seller edits stock by hand, tell a linked Mercado Libre item the product's TOTAL available (every variant,
 * every location), so it cannot oversell. Best-effort: the edit already happened, and the reconcile job repairs a miss.
 */
export async function pushProductStockToMl(scope: { resolve: (key: string) => any }, productId: string): Promise<void> {
  try {
    if (!(await isEnabled('ml.sync_enabled'))) return
    const ml = scope.resolve(MERCADOLIBRE_MODULE) as MercadolibreModuleService
    const available = await getProductAvailableQuantity(scope, productId)
    if (available != null) await ml.pushStockToMl({ productId, availableQuantity: available })
  } catch (e) {
    console.error('[ml-stock-push] failed', productId, e)
  }
}
