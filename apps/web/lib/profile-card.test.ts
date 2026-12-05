import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Next's own matcher, so the rewrite test uses the same path syntax as next.config.ts without a new dependency.
// @ts-expect-error Next ships no types for its compiled copy of path-to-regexp
import { pathToRegexp } from 'next/dist/compiled/path-to-regexp'
import { buildCustomRoute } from 'next/dist/lib/build-custom-route'
import config from '../next.config'
import { FRAME_PROTECTED_SOURCE } from './chrome'
import { GET as card } from '../app/p/[handle]/card/route'
import { GET as oembed } from '../app/oembed/route'
import { CARD_HEIGHT, CARD_WIDTH, cardHeaders, embedderOrigin, loadCardProfile, renderCard } from './profile-card'
import { oembedDiscoveryUrl } from './oembed'

const profile = {
  did: 'did:plc:abc',
  handle: 'alice.test',
  displayName: 'Alice <b>Example</b>',
  description: 'Hello   there.\nI build things.',
  avatar: { url: '/img/sig/abc.png' },
  jobTitle: null, company: null, location: 'Nowhere', pronouns: null,
  links: [{ label: 'Site', url: 'https://alice.example/' }, { label: 'Bad', url: 'javascript:alert(1)' }],
  socialLinks: [{ label: 'Blog "x"', url: 'https://blog.example/?a=1&b=2' }, { label: 'Third', url: 'https://third.example/' }, { label: 'Fourth', url: 'https://fourth.example/' }],
  wallets: [{ chain: 'eth', address: '0xSECRETWALLET', label: null }],
  backgroundColor: '#112233',
  hiddenSections: [],
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const err = (status: number, code: string) => new Response(JSON.stringify({ error: { code, message: 'x' } }), { status })

describe('renderCard', () => {
  const html = renderCard(profile as never, { deliveryBase: 'https://img.example/', profileUrl: 'https://blueyvatar.test/p/alice.test' })

  it('shows avatar, escaped name, collapsed bio, and at most three links plus the profile link', () => {
    expect(html).toContain('src="https://img.example/img/sig/abc.png"')
    expect(html).toContain('Alice &lt;b&gt;Example&lt;/b&gt;')
    expect(html).toContain('Hello there. I build things.')
    expect(html).toContain('https://alice.example/')
    expect(html).toContain('https://blog.example/?a=1&amp;b=2')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('fourth.example')
    expect(html).toContain('href="https://blueyvatar.test/p/alice.test"')
  })
  it('never shows wallets or location and follows the background color', () => {
    expect(html).not.toContain('0xSECRETWALLET')
    expect(html).not.toContain('Nowhere')
    expect(html).toContain('background:#112233')
  })
  it('is 415 by 228', () => {
    expect([CARD_WIDTH, CARD_HEIGHT]).toEqual([415, 228])
    expect(html).toContain('width:415px;height:228px')
  })
  it('falls back to white without a valid color', () => {
    expect(renderCard({ ...profile, backgroundColor: 'red; x' } as never, { deliveryBase: 'https://i', profileUrl: 'https://p' })).toContain('background:#ffffff')
  })
})

describe('embedderOrigin', () => {
  const own = ['blueyvatar.test']
  const h = (o: Record<string, string>) => new Headers(o)
  it('is undefined for direct visits and same-site embeds', () => {
    expect(embedderOrigin(h({}), own)).toBeUndefined()
    expect(embedderOrigin(h({ 'sec-fetch-dest': 'document', referer: 'https://other.example/x' }), own)).toBeUndefined()
    expect(embedderOrigin(h({ 'sec-fetch-dest': 'iframe', referer: 'https://blueyvatar.test/p/a' }), own)).toBeUndefined()
    expect(embedderOrigin(h({ 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' }), own)).toBeUndefined()
  })
  it('returns the embedding origin, or "null" when a cross-site frame hides it', () => {
    expect(embedderOrigin(h({ 'sec-fetch-dest': 'iframe', referer: 'https://blog.example/post?x=1' }), own)).toBe('https://blog.example')
    expect(embedderOrigin(h({ 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' }), own)).toBe('null')
  })
})

describe('loadCardProfile', () => {
  it('drops hidden sections a second time', async () => {
    const fetchImpl = vi.fn(async () => ok({ ...profile, hiddenSections: ['links'] }))
    const r = await loadCardProfile('alice.test', { deliveryUrl: 'http://d', fetchImpl: fetchImpl as never })
    expect(r.kind).toBe('ok')
    // applyHiddenSections is the shared rule; whatever it removes must not reach the card.
    const { applyHiddenSections } = await import('@blueyvatar/core/profile-sections')
    expect(r.kind === 'ok' && r.profile.links).toEqual((applyHiddenSections({ ...profile, hiddenSections: ['links'] }) as { links?: unknown }).links)
  })
  it('maps hidden, unknown, and restricted profiles to the same not_found', async () => {
    for (const [status, code] of [[404, 'not_found'], [403, 'access_denied'], [400, 'invalid_identifier']] as const) {
      expect((await loadCardProfile('x', { deliveryUrl: 'http://d', fetchImpl: (async () => err(status, code)) as never })).kind).toBe('not_found')
    }
  })
  it('forwards the embedder origin and key, never caches them, and shows the plan gate', async () => {
    const fetchImpl = vi.fn(async () => err(403, 'tier_required'))
    const r = await loadCardProfile('alice.test', { deliveryUrl: 'http://d/', token: 'pk_x', embedder: 'https://blog.example', fetchImpl: fetchImpl as never })
    expect(r.kind).toBe('forbidden')
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://d/profile/alice.test?token=pk_x')
    expect(init.cache).toBe('no-store')
    expect(init.headers).toEqual({ origin: 'https://blog.example' })
  })
  it('maps other failures', async () => {
    expect((await loadCardProfile('x', { deliveryUrl: 'http://d', fetchImpl: (async () => err(429, 'rate_limited')) as never })).kind).toBe('busy')
    expect((await loadCardProfile('x', { deliveryUrl: 'http://d', fetchImpl: (async () => err(500, 'internal')) as never })).kind).toBe('error')
    expect((await loadCardProfile('x', { deliveryUrl: 'http://d', fetchImpl: (async () => { throw new Error('down') }) as never })).kind).toBe('error')
  })
})

describe('card and oEmbed routes', () => {
  beforeEach(() => {
    process.env.PUBLIC_URL = 'https://blueyvatar.test'
    process.env.DELIVERY_URL = 'http://delivery.test'
    process.env.PUBLIC_DELIVERY_URL = 'https://img.blueyvatar.test'
  })
  afterEach(() => vi.unstubAllGlobals())
  const stub = (res: () => Response) => { const f = vi.fn(async () => res()); vi.stubGlobal('fetch', f); return f }
  const ctx = (handle: string) => ({ params: Promise.resolve({ handle }) })

  it('card response allows framing: frame-ancestors * and no X-Frame-Options', async () => {
    stub(() => ok(profile))
    const res = await card(new Request('https://blueyvatar.test/p/alice.test/card'), ctx('alice.test'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toContain('frame-ancestors *')
    expect(res.headers.get('x-frame-options')).toBeNull()
    expect(await res.text()).toContain('Alice &lt;b&gt;')
  })
  it('card for an unknown profile is a 404 card that can still be framed', async () => {
    stub(() => err(404, 'not_found'))
    const res = await card(new Request('https://blueyvatar.test/p/nobody/card'), ctx('nobody'))
    expect(res.status).toBe(404)
    expect(res.headers.get('content-security-policy')).toContain('frame-ancestors *')
  })
  it('a cross-site frame is sent to delivery with its origin so the hovercard plan check applies', async () => {
    const f = stub(() => err(403, 'tier_required'))
    const res = await card(new Request('https://blueyvatar.test/p/alice.test/card', { headers: { 'sec-fetch-dest': 'iframe', referer: 'https://blog.example/post' } }), ctx('alice.test'))
    expect(res.status).toBe(403)
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toEqual({ origin: 'https://blog.example' })
  })

  it('no route handler other than the card grants framing; the oEmbed JSON gets the site-wide deny from next.config', async () => {
    stub(() => ok(profile))
    const others = [await oembed(new Request('https://blueyvatar.test/oembed?url=https%3A%2F%2Fblueyvatar.test%2Fp%2Falice.test'))]
    for (const r of others) {
      expect(r.headers.get('content-security-policy') ?? '').not.toContain('frame-ancestors *')
    }
    // Only the card sets a framing allowance, and cardHeaders is the single place that does.
    expect(Object.values(cardHeaders('https://i')).join(' ')).toContain('frame-ancestors *')
  })

  describe('clickjacking headers from next.config', () => {
    // Compiled the way Next.js compiles header rules (strict, case-insensitive, matched before rewrites).
    const matching = async (path: string) =>
      (await config.headers!()).filter((r) => new RegExp(buildCustomRoute('header', r).regex).test(path)).flatMap((r) => r.headers.map((h) => ({ key: h.key.toLowerCase(), value: h.value })))
    const framing = (hs: { key: string; value: string }[]) => hs.filter((h) => h.key === 'x-frame-options' || h.value.includes('frame-ancestors'))

    it('deny cross-origin framing on every page, including admin, account, login, OAuth, profiles and oEmbed', async () => {
      for (const path of ['/', '/pricing', '/docs', '/docs/errors', '/login', '/logout', '/account', '/account/keys', '/admin', '/admin/users/1', '/oauth/callback', '/report', '/integrations', '/p/alice.test', '/a/alice.test', '/embed/demo', '/oembed', '/api/health', '/p/a/cardx', '/p/a/card/x', '/p/foocard']) {
        expect(framing(await matching(path)), path).toEqual([
          { key: 'content-security-policy', value: "frame-ancestors 'self'" },
          { key: 'x-frame-options', value: 'SAMEORIGIN' },
        ])
      }
    })

    it('leave both card URL forms to the card route, which allows any site to frame it', async () => {
      for (const path of ['/p/alice.test/card', '/p/alice.test.card', '/p/Alice.Test/card']) {
        expect(framing(await matching(path)), path).toEqual([])
        expect((await matching(path)).some((h) => h.key === 'content-security-policy'), path).toBe(false)
      }
    })

    it('send one frame-ancestors policy per page: no other rule sets a CSP or X-Frame-Options', async () => {
      const rules = (await config.headers!()).filter((r) => r.headers.some((h) => /^(content-security-policy|x-frame-options)$/i.test(h.key)))
      expect(rules.map((r) => r.source)).toEqual([FRAME_PROTECTED_SOURCE])
    })
  })

  it('rewrites /p/{handle}.card to the card route and leaves other paths alone', async () => {
    const [rule] = (await config.rewrites!()) as { source: string; destination: string }[]
    const re = pathToRegexp(rule!.source)
    expect(re.exec('/p/alice.test.card')?.[1]).toBe('alice.test')
    expect(re.exec('/p/alice.test')).toBeNull()
    expect(re.exec('/p/alice.test/card')).toBeNull()
    expect(rule!.destination).toBe('/p/:handle/card')
  })

  const oe = (qs: string) => oembed(new Request(`https://blueyvatar.test/oembed?${qs}`))
  const own = encodeURIComponent('https://blueyvatar.test/p/alice.test')
  it('oEmbed returns a rich 1.0 body with the card iframe', async () => {
    stub(() => ok(profile))
    const res = await oe(`url=${own}&format=json`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ version: '1.0', type: 'rich', width: 415, height: 228, provider_name: 'BlueyVatar', provider_url: 'https://blueyvatar.test', title: 'Alice <b>Example</b>' })
    expect(body.html).toBe('<iframe src="https://blueyvatar.test/p/alice.test/card" width="415" height="228" style="border:0;max-width:100%" loading="lazy" title="Alice &lt;b&gt;Example&lt;/b&gt; on BlueyVatar"></iframe>')
  })
  it('oEmbed accepts the card and .card forms and defaults to json', async () => {
    stub(() => ok(profile))
    expect((await oe(`url=${encodeURIComponent('https://blueyvatar.test/p/alice.test/card')}`)).status).toBe(200)
    expect((await oe(`url=${encodeURIComponent('https://blueyvatar.test/p/alice.test.card')}`)).status).toBe(200)
  })
  it('oEmbed answers 404 for foreign hosts, other paths, and hidden or unknown profiles; 501 for xml; 400 without url', async () => {
    const f = stub(() => err(404, 'not_found'))
    expect((await oe(`url=${own}`)).status).toBe(404)
    f.mockClear()
    expect((await oe(`url=${encodeURIComponent('https://evil.example/p/alice.test')}`)).status).toBe(404)
    expect((await oe(`url=${encodeURIComponent('https://blueyvatar.test/account')}`)).status).toBe(404)
    expect(f).not.toHaveBeenCalled()
    expect((await oe(`url=${own}&format=xml`)).status).toBe(501)
    expect((await oe('format=json')).status).toBe(400)
  })

  it('profile pages advertise the discovery URL on this site', () => {
    expect(oembedDiscoveryUrl('alice.test', 'https://blueyvatar.test/')).toBe(`https://blueyvatar.test/oembed?url=${own}&format=json`)
  })
})
