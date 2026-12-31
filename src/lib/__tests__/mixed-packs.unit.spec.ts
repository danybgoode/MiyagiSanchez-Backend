import { cleanMixGroupName, mixGroupKey, priceMixedLines, tierFor, type MixLine } from '../mixed-packs'
import { boxFor, piecesPerProduct, planParcels } from '../parcels'

const LADDER = [
  { min_quantity: 1, max_quantity: 2, amount: 9000 },
  { min_quantity: 3, max_quantity: 11, amount: 7500 },
  { min_quantity: 12, max_quantity: null, amount: 6000 },
]
const line = (id: string, quantity: number, over: Partial<MixLine> = {}): MixLine => ({ id, quantity, unit_price: 9000, group: 'calcetines', tiers: LADDER, ...over })
const prices = (lines: MixLine[]) => Object.fromEntries(priceMixedLines(lines).map((p) => [p.id, p.unit_price]))

describe('pieces of one group count together', () => {
  it('twelve different pairs get the dozen price; eleven do not', () => {
    const pairs = (n: number) => Array.from({ length: n }, (_, i) => line(`l${i}`, 1))
    expect(new Set(Object.values(prices(pairs(12))))).toEqual(new Set([6000]))
    expect(new Set(Object.values(prices(pairs(11))))).toEqual(new Set([7500]))
    expect(prices(pairs(2))).toEqual({ l0: 9000, l1: 9000 })
  })
  it('each product keeps its own price list; the total only picks the tier', () => {
    const dear = LADDER.map((t) => ({ ...t, amount: t.amount * 2 }))
    expect(prices([line('a', 5), line('b', 7, { tiers: dear, unit_price: 18000 })])).toEqual({ a: 6000, b: 12000 })
  })
  it('other groups and products sold on their own do not count, and are not touched', () => {
    expect(prices([line('a', 2), line('b', 10, { group: 'boxers', unit_price: 7500 }), line('c', 30, { group: null })])).toEqual({ a: 9000, b: 7500 })
  })
  it('never raises what a line already costs, and leaves a line with no price list alone', () => {
    expect(prices([line('a', 12, { unit_price: 5000 }), line('b', 1, { tiers: [] })])).toEqual({ a: 5000, b: 9000 })
  })
  it('names match whatever the capitals, accents or spaces', () => {
    expect(mixGroupKey('  Calcetín  largo ')).toBe(mixGroupKey('calcetin LARGO'))
    expect(cleanMixGroupName('  Calcetín  largo ')).toBe('Calcetín largo')
    for (const none of ['', '   ', null, 7, undefined]) expect(mixGroupKey(none)).toBeNull()
  })
  it('has no tier for a quantity the list does not cover', () => {
    expect(tierFor([{ min_quantity: 3, max_quantity: null, amount: 1 }], 2)).toBeNull()
  })
})

describe('what is weighed for shipping', () => {
  const piece = { title: 'Par', quantity: 1, weightGrams: 60, valueCents: 9000, group: 'calcetines' as string | null }
  it('twelve different pairs are one parcel with the weight and value of twelve', () => {
    expect(planParcels(Array.from({ length: 12 }, () => piece))).toEqual([{ title: 'Par', weightGrams: 720, valueCents: 108000, pieces: 12, mixed: true, pieceGrams: 60 }])
  })
  it('products that do not mix keep their own parcel, with every piece weighed', () => {
    expect(planParcels([{ ...piece, group: null, quantity: 3 }, { ...piece, group: null }]).map((p) => p.weightGrams)).toEqual([180, 60])
  })
  it('the box grows only past the weight it is meant for', () => {
    const box = { length: 20, width: 15, height: 10 }
    expect(boxFor(box, 400, 500)).toEqual(box)
    expect(boxFor(box, 4000, 500)).toEqual({ length: 40, width: 30, height: 20 })
  })
  it('an unusable number of pieces counts as one', () => {
    expect([...piecesPerProduct(['a', 'b', 'c', 'constructor'], { a: 12, b: -4, c: '2.5' })]).toEqual([['a', 12], ['b', 1], ['c', 1], ['constructor', 1]])
  })
})
