import type SellerModuleService from '../modules/seller/service'

export type OwnSeller = Awaited<ReturnType<SellerModuleService['listSellers']>>[number]

/** Every shop this person owns, oldest first. The caller must have verified who the person is. */
export async function listOwnSellers(
  sellerService: Pick<SellerModuleService, 'listSellers'>,
  clerkUserId: string,
): Promise<OwnSeller[]> {
  return sellerService.listSellers({ clerk_user_id: clerkUserId }, { order: { created_at: 'ASC' }, take: 50 } as never)
}
