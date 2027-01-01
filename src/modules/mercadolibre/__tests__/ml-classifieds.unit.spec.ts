import { ClassifiedError, classifiedPayload, classifieds, parseClassified, splitPhone } from '../classifieds'

const ad = {
  category_id: 'MLM170375', title: 'Departamento', price: 5_000_000, currency_id: 'MXN', description: 'Con terraza', pictures: ['https://a.mx/1.jpg', 'http://a.mx/2.jpg'],
  attributes: [{ id: 'BEDROOMS', value_name: '2' }, { id: 'bad id', value_name: 'x' }],
  location: { address_line: 'Playacar', city_id: 'TUxNQ1NPTDI3MzE', neighborhood: 'Playacar Fase II', latitude: 20.6, longitude: -87.1 },
  contact: { name: 'Ana', email: 'a@a.mx', phone: '529841234567', whatsapp: '' },
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

describe('property ads', () => {
  it('refuses anything that is not a property, and keeps only https pictures and clean attributes', () => {
    expect(() => parseClassified({ ...ad, category_id: 'MLM1055' })).toThrow(ClassifiedError)
    expect(() => parseClassified({ ...ad, pictures: ['http://a.mx/2.jpg'] })).toThrow('picture')
    const p = parseClassified(ad)
    expect(p.pictures).toEqual(['https://a.mx/1.jpg'])
    expect(p.attributes).toEqual([{ id: 'BEDROOMS', value_name: '2' }])
  })
  it('fixes the kind of ad itself, whatever the caller sends', () => {
    const { fixed, live } = classifiedPayload(parseClassified({ ...ad, listing_type_id: 'gold_premium', buying_mode: 'buy_it_now' }), null)
    expect(fixed).toMatchObject({ buying_mode: 'classified', listing_type_id: 'silver', condition: 'not_specified' })
    expect(live).not.toHaveProperty('category_id')
    expect(live.location).toMatchObject({ city: { id: ad.location.city_id } })
    expect(live.seller_contact).toMatchObject({ country_code: '52', phone: '9841234567', country_code2: '52', phone2: '9841234567' })
  })
  it('splits phone numbers', () => {
    expect(splitPhone('9841234567')).toEqual({ country: '52', local: '9841234567' })
    expect(splitPhone('13055551234')).toEqual({ country: '1', local: '3055551234' })
  })
  it('a refused description never hides that the ad was published', async () => {
    const calls: string[] = []
    const api = classifieds('t', async (url, init) => {
      calls.push(`${init?.method} ${url.replace(/^https:\/\/[^/]+/, '')}`)
      if (url.includes('/classified_locations/')) return answer(200, { neighborhoods: [{ id: 'N1', name: 'Playacar Fase II' }] })
      if (url.endsWith('/description')) return answer(400, { message: 'no phones' })
      expect(JSON.parse(String(init?.body)).location.neighborhood).toEqual({ id: 'N1' })
      return answer(201, { id: 'MLM123456', permalink: 'https://x', status: 'active' })
    })
    await expect(api.publish(parseClassified(ad))).resolves.toMatchObject({ id: 'MLM123456', warning: expect.stringContaining('no phones') })
    expect(calls).toHaveLength(3)
  })
  it('never puts an unchecked id in an address', async () => {
    const api = classifieds('t', async () => { throw new Error('must not be called') })
    await expect(api.setStatus('MLM1/../users/me', 'closed')).rejects.toThrow('item_id')
    await expect(api.setStatus('MLM123456', 'deleted')).rejects.toThrow('status')
    await expect(api.leads('12/x', '2027-01-01', '2027-01-02')).rejects.toThrow('dates')
  })
  it('reads people and their question, one entry per contact', async () => {
    const api = classifieds('t', async (url) => url.includes('/questions/9') ? answer(200, { text: '¿Sigue en venta?' })
      : answer(200, { paging: { total: 1 }, results: [{ item_id: 'MLM1', name: 'Luis', phone: '+52 998', leads: [{ id: 'u1', contact_type: 'question', external_id: '9' }, { id: 'u2', contact_type: 'whatsapp', external_id: '' }] }], guest: [{ item_id: 'MLM1', leads: [{ id: 'g1' }] }] }))
    const leads = await api.leads('77', '2027-01-01', '2027-01-02')
    expect(leads.map((l) => [l.id, l.text])).toEqual([['u1', '¿Sigue en venta?'], ['u2', null]])
  })
})
