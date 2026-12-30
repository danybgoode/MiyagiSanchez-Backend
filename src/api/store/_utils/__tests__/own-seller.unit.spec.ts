import { execSync } from 'node:child_process'
import path from 'node:path'
import { SELLER_MODULE } from '../../../../modules/seller'
import { findOwnSeller } from '../clerk-auth'
import { POST as claim } from '../../../internal/sellers/[id]/claim/route'

const SHOPS = [
  { id: 'sel_first', slug: 'primera', clerk_user_id: 'user_a' },
  { id: 'sel_second', slug: 'segunda', clerk_user_id: 'user_a' },
  { id: 'sel_other', slug: 'ajena', clerk_user_id: 'user_b' },
]
const service = { listSellers: async (f: { clerk_user_id: string }) => SHOPS.filter((s) => s.clerk_user_id === f.clerk_user_id) }
const req = (shop?: string): any => ({ headers: shop ? { 'x-miyagi-shop': shop } : {}, scope: { resolve: () => service } })

describe('one login, several shops', () => {
  it('works in the shop the device names, and in the first one without a name', async () => {
    expect((await findOwnSeller(req('sel_second'), 'user_a'))?.id).toBe('sel_second')
    expect((await findOwnSeller(req(), 'user_a'))?.id).toBe('sel_first')
  })

  it("never opens somebody else's shop, whatever the header says", async () => {
    expect((await findOwnSeller(req('sel_other'), 'user_a'))?.id).toBe('sel_first')
    expect(await findOwnSeller(req('sel_other'), 'user_nobody')).toBeUndefined()
  })

  it('no seller route looks a shop up by owner on its own', () => {
    const root = path.resolve(__dirname, '../../sellers')
    const hits = execSync(`grep -rnE "listSellers\\(\\{ *clerk_user_id" "${root}" --include=route.ts || true`).toString()
    expect(hits).toBe('')
  })

  it('a second shop needs `additional`; a claim link alone still means one shop per person', async () => {
    const prior = process.env.MEDUSA_INTERNAL_SECRET
    process.env.MEDUSA_INTERNAL_SECRET = 'unit-test-secret'
    try {
      const updates: unknown[] = []
      const svc = {
        listSellers: async (f: { id?: string }) => f.id
          ? [{ id: 'sel_new', slug: 'nueva', status: 'active', clerk_user_id: null }]
          : [SHOPS[0]],
        updateSellers: async (u: unknown) => { updates.push(u); return u },
      }
      const locking = { execute: (_k: string, fn: () => Promise<unknown>) => fn() }
      const call = async (additional?: boolean) => {
        let status = 200
        const res: any = { status: (c: number) => { status = c; return res }, json: () => res }
        await claim({
          params: { id: 'sel_new' }, body: { clerk_user_id: 'user_a', additional },
          headers: { 'x-internal-secret': 'unit-test-secret' },
          scope: { resolve: (t: string) => (t === SELLER_MODULE ? svc : locking) },
        } as any, res)
        return status
      }
      expect(await call()).toBe(409)
      expect(updates).toHaveLength(0)
      expect(await call(true)).toBe(200)
      expect(updates).toHaveLength(1)
    } finally {
      if (prior === undefined) delete process.env.MEDUSA_INTERNAL_SECRET
      else process.env.MEDUSA_INTERNAL_SECRET = prior
    }
  })
})
