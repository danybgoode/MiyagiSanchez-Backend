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
    expect(splitPhone('5219841234567')).toEqual({ country: '52', local: '9841234567' })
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
    const { leads, truncated } = await api.leads('77', '2027-01-01', '2027-01-02')
    expect(leads.map((l) => [l.id, l.text])).toEqual([['u1', '¿Sigue en venta?'], ['u2', null]])
    expect(truncated).toBe(false)
  })
  // Every ad is paid: what nobody can confirm must never look like «it failed, try again».
  const creating = (item: () => Promise<Response>) => classifieds('t', async (url, init) => url.endsWith('/items') && init?.method === 'POST' ? item() : answer(200, {})).publish(parseClassified(ad))
  it.each([
    ['a timeout', async () => { throw new DOMException('late', 'TimeoutError') }],
    ['a gateway error', async () => answer(504, {})],
    ['a success that cannot be read', async () => new Response('<html>', { status: 201 })],
    ['a success without an ad number', async () => answer(201, { status: 'active' })],
  ])('%s while creating is an unknown outcome', async (_name, item) => {
    await expect(creating(item)).rejects.toMatchObject({ code: 'ML_OUTCOME_UNKNOWN' })
  })
  it('a clear refusal is a refusal, and a dead connection asks to reconnect', async () => {
    await expect(creating(async () => answer(400, { message: 'no quota', error: 'validation_error' }))).rejects.toMatchObject({ status: 400 })
    await expect(creating(async () => answer(401, {}))).rejects.toMatchObject({ code: 'ML_REAUTH_REQUIRED' })
  })
  it('an edit creates the description when there was none, and reports a refused one', async () => {
    const run = (post: number) => { const calls: string[] = []; return { calls, done: classifieds('t', async (url, init) => {
      calls.push(String(init?.method))
      if (url.includes('/description')) return init?.method === 'PUT' ? answer(404, {}) : answer(post, { message: 'no phones' })
      return answer(200, { id: 'MLM123456', status: 'active' })
    }).update('MLM123456', parseClassified({ ...ad, location: { ...ad.location, neighborhood: '' } })) } }
    const good = run(201), bad = run(400)
    await expect(good.done).resolves.toMatchObject({ warning: null })
    expect(good.calls).toEqual(['PUT', 'PUT', 'POST'])
    await expect(bad.done).resolves.toMatchObject({ warning: expect.stringContaining('no phones') })
  })
  it('an unreadable page of people is an error, and a list that was cut short says so', async () => {
    await expect(classifieds('t', async () => new Response('', { status: 200 })).leads('77', '2027-01-01', '2027-01-02')).rejects.toThrow()
    const endless = classifieds('t', async () => answer(200, { paging: { total: 9999 }, results: [{ item_id: 'MLM1', leads: [{ id: 'a', contact_type: 'call' }, { contact_type: 'call' }] }] }))
    const r = await endless.leads('77', '2027-01-01', '2027-01-02')
    expect(r.truncated).toBe(true)
    expect(r.leads.every((l) => l.id === 'a')).toBe(true) // a row without an id cannot be told from the next one
    const mute = classifieds('t', async (url) => url.includes('/questions/') ? answer(500, {}) : answer(200, { paging: { total: 1 }, results: [{ item_id: 'MLM1', leads: [{ id: 'u', contact_type: 'question', external_id: '9' }] }] }))
    expect((await mute.leads('77', '2027-01-01', '2027-01-02')).leads[0]).toMatchObject({ text: null, unread: true })
  })
  it('reads only the ads of the connected account', async () => {
    const api = classifieds('t', async () => answer(200, { id: 'MLM123456', status: 'closed', seller_id: 77 }))
    await expect(api.read('MLM123456', '77')).resolves.toMatchObject({ status: 'closed' })
    await expect(api.read('MLM123456', '78')).rejects.toMatchObject({ code: 'NOT_HERS' })
  })
})
