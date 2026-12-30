import { fulfillmentLocation, pickSaleLocation, planTake, planTotal, readLocationInput, readQuantity } from '../stock-plan'

const at = (location_id: string, stocked: number, reserved = 0) => ({ location_id, stocked, reserved })

describe('stock-plan', () => {
  it('a total on one location sets that location, on top of what is reserved', () => {
    expect(planTotal([at('a', 5, 2)], 10, 'a')).toEqual([{ location_id: 'a', quantity: 10 }])
    expect(planTotal([at('a', 5, 2)], 3, 'a')).toEqual([])
    expect(planTotal([], 4, 'a')).toEqual([{ location_id: 'a', quantity: 4 }])
  })

  it('a bigger total goes to the main location; a smaller one empties it first, then the others', () => {
    const two = [at('a', 6), at('b', 4)]
    expect(planTotal(two, 15, 'b')).toEqual([{ location_id: 'b', quantity: 9 }])
    expect(planTotal(two, 8, 'b')).toEqual([{ location_id: 'b', quantity: 2 }])
    expect(planTotal(two, 3, 'b')).toEqual([{ location_id: 'b', quantity: 0 }, { location_id: 'a', quantity: 3 }])
  })

  it('a sale comes from a place that covers it all, else from the fullest', () => {
    expect(pickSaleLocation([at('a', 2), at('b', 9)], 5, 'a')).toBe('b')
    expect(pickSaleLocation([at('a', 2), at('b', 3)], 5, 'a')).toBe('b')
    expect(pickSaleLocation([at('a', 9), at('b', 9)], 5, 'b')).toBe('b')
    expect(pickSaleLocation([], 1)).toBeNull()
  })

  it('a Mercado Libre sale splits only when no single place covers it, and never goes below zero', () => {
    expect(planTake([at('a', 2), at('b', 9)], 5)).toEqual([{ location_id: 'b', quantity: 5 }])
    expect(planTake([at('a', 2), at('b', 3)], 4)).toEqual([{ location_id: 'b', quantity: 3 }, { location_id: 'a', quantity: 1 }])
    expect(planTake([at('a', 2, 2), at('b', 1)], 4)).toEqual([{ location_id: 'b', quantity: 1 }])
  })

  it('an order ships from where it was reserved, and names no place when there are several or none', () => {
    expect(fulfillmentLocation([{ location_id: 'b' }, { location_id: 'b' }])).toBe('b')
    expect(fulfillmentLocation([{ location_id: 'a' }, { location_id: 'b' }])).toBeUndefined()
    expect(fulfillmentLocation([])).toBeUndefined()
  })

  it('a location needs a name and an address; an edit changes only what it names', () => {
    expect(readLocationInput({ name: ' Canal del Norte ', address: 'Canal del Norte 1' })).toEqual({ ok: true, value: { name: 'Canal del Norte', address: 'Canal del Norte 1' } })
    expect(readLocationInput({ name: 'X' }).ok).toBe(false)
    expect(readLocationInput({ city: 'CDMX' }, true)).toEqual({ ok: true, value: { city: 'CDMX' } })
    expect(readLocationInput({ name: '  ' }, true).ok).toBe(false)
  })

  it('a count is a whole number from zero up, never rounded', () => {
    expect([0, 7].map(readQuantity)).toEqual([0, 7])
    expect([-1, 1.5, '3', null, NaN].map(readQuantity)).toEqual([null, null, null, null, null])
  })
})
