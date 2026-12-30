import { orderKey, orderKeyMatches } from '../order-link'

const SECRET = 'sk_test_example'
/** Shared with the storefront's spec: the website makes the link and this service checks it. */
const EXAMPLE = '06dSXzsz51JXm2Bm4r8-pJkpkr05m_ctSNYb1qgwGcI'

describe('the private link to one order', () => {
  it('makes the same key the storefront makes', () => {
    expect(orderKey('order_01EXAMPLE', SECRET)).toBe(EXAMPLE)
    expect(orderKeyMatches('order_01EXAMPLE', EXAMPLE, SECRET)).toBe(true)
  })

  it('opens no other order, and nothing with another secret', () => {
    expect(orderKeyMatches('order_01OTHER', EXAMPLE, SECRET)).toBe(false)
    expect(orderKeyMatches('order_01EXAMPLE', EXAMPLE, 'sk_test_else')).toBe(false)
  })

  it('refuses a missing, repeated or altered key, and everything when no secret is set', () => {
    for (const bad of [undefined, null, '', [EXAMPLE], EXAMPLE.slice(0, -1), EXAMPLE + 'A', 'x'.repeat(EXAMPLE.length)]) {
      expect(orderKeyMatches('order_01EXAMPLE', bad, SECRET)).toBe(false)
    }
    expect(orderKey('order_01EXAMPLE', undefined)).toBeNull()
    expect(orderKeyMatches('order_01EXAMPLE', EXAMPLE, '')).toBe(false)
  })
})
