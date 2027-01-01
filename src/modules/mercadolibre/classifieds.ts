/**
 * Property ads on Mercado Libre (epic real-estate-agency, D11): classifieds, not products. Nothing here touches Medusa
 * products, stock or orders; the property itself lives with the storefront, which builds the ad's content.
 *
 * What this file guards, because it holds the seller's token: only real estate categories can be published, the kind of
 * ad is fixed here and never taken from the caller, and an id only ever reaches a URL after its shape is checked.
 * Mercado Libre itself refuses an item of another account, since the token is the seller's own.
 */
import { parseMlErrorBody } from './client'

const ML_API = process.env.ML_API_BASE ?? 'https://api.mercadolibre.com'

/** Leaf categories of Inmuebles › Venta that the storefront's kinds of property map to. */
export const PROPERTY_CATEGORIES = new Set(['MLM170527', 'MLM170375', 'MLM170363', 'MLM1474', 'MLM170361'])

export type ClassifiedInput = {
  category_id: string
  title: string
  price: number
  currency_id: 'MXN' | 'USD'
  description: string
  pictures: string[]
  attributes: { id: string; value_name: string }[]
  location: { address_line: string; city_id: string; neighborhood: string; latitude: number; longitude: number; zip_code?: string }
  contact: { name: string; email: string; phone: string; whatsapp: string }
  video_id?: string
}
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export class ClassifiedError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

const isHttps = (u: unknown): u is string => { try { return typeof u === 'string' && new URL(u).protocol === 'https:' } catch { return false } }
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function parseClassified(raw: unknown): ClassifiedInput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const refuse = (what: string): never => { throw new ClassifiedError(422, 'INVALID_AD', what) }
  if (!PROPERTY_CATEGORIES.has(r.category_id)) refuse('category_id is not a property category')
  const title = str(r.title, 200), description = str(r.description, 20_000)
  if (!title) refuse('title required')
  if (!Number.isFinite(r.price) || r.price <= 0) refuse('price required')
  if (r.currency_id !== 'MXN' && r.currency_id !== 'USD') refuse('currency_id must be MXN or USD')
  const pictures = (Array.isArray(r.pictures) ? r.pictures : []).filter(isHttps).slice(0, 30)
  if (!pictures.length) refuse('at least one picture required')
  const l = r.location ?? {}, c = r.contact ?? {}
  if (!/^[\w-]{6,80}$/.test(String(l.city_id ?? ''))) refuse('location.city_id required')
  if (!Number.isFinite(l.latitude) || !Number.isFinite(l.longitude)) refuse('location point required')
  const phone = str(c.phone, 20).replace(/\D/g, '')
  if (!str(c.email, 254) || phone.length < 10) refuse('contact email and phone required')
  return {
    category_id: r.category_id, title, price: r.price, currency_id: r.currency_id, description, pictures,
    attributes: (Array.isArray(r.attributes) ? r.attributes : []).filter((a: any) => /^[A-Z_]{2,60}$/.test(a?.id) && str(a?.value_name, 120)).map((a: any) => ({ id: a.id, value_name: str(a.value_name, 120) })),
    location: { address_line: str(l.address_line, 200), city_id: l.city_id, neighborhood: str(l.neighborhood, 120), latitude: l.latitude, longitude: l.longitude, ...(/^\d{5}$/.test(l.zip_code) ? { zip_code: l.zip_code } : {}) },
    contact: { name: str(c.name, 80), email: str(c.email, 254), phone, whatsapp: str(c.whatsapp, 20).replace(/\D/g, '') },
    ...(/^[\w-]{11}$/.test(String(r.video_id ?? '')) ? { video_id: r.video_id } : {}),
  }
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
/** Country code apart from the local number: «529981234567» → 52 + 9981234567. */
export function splitPhone(digits: string): { country: string; local: string } {
  if (/^521\d{10}$/.test(digits)) return { country: '52', local: digits.slice(3) } // the old mobile prefix, still pasted
  return digits.length > 10 ? { country: digits.slice(0, -10), local: digits.slice(-10) } : { country: '52', local: digits }
}

export function classifiedPayload(ad: ClassifiedInput, neighborhoodId: string | null): { fixed: Record<string, unknown>; live: Record<string, unknown> } {
  const phone = splitPhone(ad.contact.phone), wa = splitPhone(ad.contact.whatsapp || ad.contact.phone)
  const { latitude, longitude, address_line, city_id, zip_code } = ad.location
  return {
    // Chosen once: Mercado Libre does not let an ad change these, so an edit never sends them.
    fixed: { category_id: ad.category_id, buying_mode: 'classified', listing_type_id: 'silver', channels: ['marketplace'], condition: 'not_specified', available_quantity: 1 },
    live: {
      title: ad.title, price: ad.price, currency_id: ad.currency_id, pictures: ad.pictures.map((source) => ({ source })), attributes: ad.attributes,
      location: { address_line, latitude, longitude, ...(zip_code ? { zip_code } : {}), ...(neighborhoodId ? { neighborhood: { id: neighborhoodId } } : { city: { id: city_id } }) },
      seller_contact: { contact: ad.contact.name, other_info: '', country_code: phone.country, area_code: '', phone: phone.local, country_code2: wa.country, area_code2: '', phone2: wa.local, email: ad.contact.email, webpage: '' },
      ...(ad.video_id ? { video_id: ad.video_id } : {}),
    },
  }
}

export function classifieds(token: string, doFetch: Fetch = fetch) {
  async function call<T>(method: string, path: string, body?: unknown, { ms = 20_000, emptyOk = false } = {}): Promise<T> {
    const res = await doFetch(`${ML_API}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms),
    })
    if (res.status === 401) throw new ClassifiedError(401, 'ML_REAUTH_REQUIRED', 'Mercado Libre no longer accepts this connection')
    if (!res.ok) {
      const refusal = await parseMlErrorBody(res)
      throw new ClassifiedError(res.status, refusal?.code ?? 'ML_REFUSED', refusal?.message ?? `Mercado Libre answered ${res.status}`)
    }
    // A success we cannot read is not an empty success: «no leads» and «an ad without a number» would both be lies.
    try { return (await res.json()) as T } catch (e) { if (emptyOk) return {} as T; throw e }
  }
  const itemId = (id: unknown): string => {
    if (typeof id !== 'string' || !/^MLM\d{5,15}$/.test(id)) throw new ClassifiedError(422, 'INVALID_AD', 'item_id required')
    return id
  }

  /** Their id for her neighbourhood when they know it by that name; otherwise the ad says the city, which is also valid. */
  async function neighborhood(ad: ClassifiedInput): Promise<string | null> {
    if (!ad.location.neighborhood) return null
    try {
      const city = await call<{ neighborhoods?: { id: string; name: string }[] }>('GET', `/classified_locations/cities/${encodeURIComponent(ad.location.city_id)}`, undefined, { ms: 6_000 })
      const want = plain(ad.location.neighborhood)
      return city.neighborhoods?.find((n) => plain(n.name) === want)?.id ?? null
    } catch { return null }
  }

  type Item = { id: string; permalink?: string; status?: string; seller_id?: number | string }
  const describe = (method: 'POST' | 'PUT', id: string, plain_text: string) =>
    call(method, `/items/${id}/description${method === 'PUT' ? '?api_version=2' : ''}`, { plain_text }, { ms: 10_000, emptyOk: true })
  const show = (i: Item) => ({ id: i.id, permalink: i.permalink ?? null, status: i.status ?? null })

  return {
    async publish(ad: ClassifiedInput) {
      const { fixed, live } = classifiedPayload(ad, await neighborhood(ad))
      // Every ad is paid. Only a clear refusal means «there is no ad»; a timeout, a gateway error or an answer we cannot
      // read means NOBODY KNOWS, and the caller must not offer to publish again until somebody has looked.
      const unknown = () => new ClassifiedError(502, 'ML_OUTCOME_UNKNOWN', 'Mercado Libre did not confirm whether the ad was created')
      const item = await call<Item>('POST', '/items', { ...fixed, ...live }).catch((e) => {
        throw e instanceof ClassifiedError && e.status >= 400 && e.status < 500 && e.status !== 408 ? e : unknown()
      })
      if (!/^MLM\d{5,15}$/.test(String(item?.id))) throw unknown()
      // The ad exists from here on: a refused description is reported, never turned into «it failed», which would
      // make her publish a second, also paid, ad.
      let warning: string | null = null
      if (ad.description) await describe('POST', item.id, ad.description).catch((e: Error) => { warning = e.message })
      return { ...show(item), warning }
    },
    async update(id: unknown, ad: ClassifiedInput) {
      const item = await call<Item>('PUT', `/items/${itemId(id)}`, classifiedPayload(ad, await neighborhood(ad)).live)
      let warning: string | null = null
      if (ad.description) await describe('PUT', itemId(id), ad.description)
        // The first one may have been refused, and then there is nothing to replace.
        .catch((e: ClassifiedError) => { if (e.status !== 404) throw e; return describe('POST', itemId(id), ad.description) })
        .catch((e: Error) => { warning = e.message })
      return { ...show(item), warning }
    },
    async setStatus(id: unknown, status: unknown) {
      if (status !== 'active' && status !== 'paused' && status !== 'closed') throw new ClassifiedError(422, 'INVALID_AD', 'status must be active, paused or closed')
      return show(await call<Item>('PUT', `/items/${itemId(id)}`, { status }))
    },
    /** Only her own ads: anybody's can be read on Mercado Libre, and hers is the only one that may be attached to a property. */
    async read(id: unknown, mlUserId: string) {
      const item = await call<Item>('GET', `/items/${itemId(id)}`)
      if (!mlUserId || String(item.seller_id ?? '') !== mlUserId) throw new ClassifiedError(404, 'NOT_HERS', 'The ad belongs to another account')
      return show(item)
    },
    /** People who left their details. Anonymous clicks carry no way to answer, so they are not enquiries. */
    async leads(mlUserId: string, from: string, to: string) {
      if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to) || !/^\d+$/.test(mlUserId)) throw new ClassifiedError(422, 'INVALID_AD', 'dates required')
      type Row = { item_id: string; name?: string; email?: string; phone?: string; leads?: { id: string; contact_type?: string; created_at?: string; external_id?: string }[] }
      const rows: Row[] = []
      let truncated = true // until the last page is seen
      for (let offset = 0; offset < 1_000; offset += 50) {
        const page = await call<{ results?: Row[]; paging?: { total?: number } }>('GET', `/vis/users/${mlUserId}/leads/buyers?offset=${offset}&limit=50&date_from=${from}&date_to=${to}`)
        rows.push(...(page.results ?? []))
        if (!page.results?.length || rows.length >= (page.paging?.total ?? 0)) { truncated = false; break }
      }
      const flat = rows.flatMap((r) => (r.leads ?? []).filter((l) => !!l.id).map((l) => ({ id: l.id, item_id: r.item_id, name: r.name ?? '', email: r.email ?? null, phone: r.phone ?? null, type: l.contact_type ?? 'question', created_at: l.created_at ?? null, question_id: l.contact_type === 'question' ? l.external_id : undefined })))
      // Five at a time. A question that cannot be read says so, so the enquiry is never kept as if they had asked nothing.
      const leads: Array<Omit<(typeof flat)[number], 'question_id'> & { text: string | null; unread: boolean }> = []
      for (let i = 0; i < flat.length; i += 5) {
        leads.push(...(await Promise.all(flat.slice(i, i + 5).map(async ({ question_id, ...lead }) => {
          if (!question_id || !/^\d+$/.test(question_id)) return { ...lead, text: null, unread: false }
          return call<{ text?: string }>('GET', `/questions/${question_id}?api_version=4`).then((q) => ({ ...lead, text: q.text ?? null, unread: !q.text }), () => ({ ...lead, text: null, unread: true }))
        }))))
      }
      return { leads, truncated }
    },
    /** How many ads her paid package still has. */
    async packs(mlUserId: string) {
      type Pack = { category_id?: string; description?: string; status?: string; remaining_listings?: number; listing_details?: { listing_type_id?: string; available_listings?: number; remaining_listings?: number; used_listings?: number }[] }
      const packs = await call<Pack[]>('GET', `/users/${mlUserId}/classifieds_promotion_packs?categoryId=MLM1459`).catch((e: ClassifiedError) => { if (e.status === 404) return []; throw e })
      return (Array.isArray(packs) ? packs : [packs]).map((p) => ({ name: p.description ?? 'Paquete', status: p.status ?? null, remaining: p.remaining_listings ?? p.listing_details?.reduce((n, d) => n + (d.remaining_listings ?? d.available_listings ?? 0), 0) ?? null }))
    },
  }
}
