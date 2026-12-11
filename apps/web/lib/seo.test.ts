import { describe, expect, it, vi } from 'vitest'
import robots from '../app/robots'
import { applyHiddenSections } from '@blueyvatar/core/profile-sections'
import { pageMetadata, pricingDescription, ROBOTS_ALLOW, ROBOTS_DISALLOW, siteUrl, STATIC_PAGES } from './site'
import { PRICING } from './pricing'
import { jsonLdString, personJsonLd, profileCanonical, sitemapIndexXml, urlsetXml } from './seo'
import { profileMetadata, type PublicProfile } from './profile-page'
import { profilesSitemap, rootSitemap, type SitemapSource } from './sitemap'
import { bskyLabelCheck, checkLabels, countEligibleProfiles, eligibleProfiles, saveLabelChecks, storedLabelChecks, type SitemapProfile } from './sitemap-store'
import { testDbUrl, useSchema } from './testing/pg-schema'
import { reportError } from './obs'
import type * as Obs from './obs'
vi.mock('./obs', async (importOriginal) => ({ ...(await importOriginal<typeof Obs>()), reportError: vi.fn() }))

const base = 'https://blueyvatar.com'

describe('siteUrl', () => {
  it('defaults to the canonical host and strips paths and trailing slashes', () => {
    expect(siteUrl(undefined)).toBe('https://blueyvatar.com')
    expect(siteUrl('')).toBe('https://blueyvatar.com')
    expect(siteUrl('https://staging.example.com/')).toBe('https://staging.example.com')
    expect(siteUrl('not a url')).toBe('https://blueyvatar.com')
    expect(siteUrl('javascript:alert(1)')).toBe('https://blueyvatar.com')
  })
})

describe('robots', () => {
  const r = robots()
  const rule = Array.isArray(r.rules) ? r.rules[0]! : r.rules
  it('allows public paths and disallows private ones', () => {
    expect(rule.userAgent).toBe('*')
    expect(rule.allow).toEqual(expect.arrayContaining(['/', '/p/', '/a/', '/policy', '/privacy', '/docs', '/pricing']))
    expect(rule.disallow).toEqual(['/account', '/oauth', '/login', '/logout', '/report', '/api', '/admin'])
  })
  it('never allows a disallowed path and points at the sitemap', () => {
    for (const d of ROBOTS_DISALLOW) expect(ROBOTS_ALLOW.some((a) => a !== '/' && d.startsWith(a))).toBe(false)
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/)
  })
})

describe('canonical output', () => {
  it('uses the site URL for profiles and the custom domain when verified', () => {
    expect(profileCanonical('alice.test', null, base)).toBe('https://blueyvatar.com/p/alice.test')
    expect(profileCanonical('alice.test', undefined, 'https://x.test')).toBe('https://x.test/p/alice.test')
    expect(profileCanonical('alice.test', 'me.alice.dev', base)).toBe('https://me.alice.dev/')
  })
  it('puts the canonical URL on page and profile metadata', () => {
    expect(pageMetadata('/pricing', 'T', 'D', base).alternates.canonical).toBe('https://blueyvatar.com/pricing')
    const p: PublicProfile = { did: 'did:plc:a', handle: 'alice.test', displayName: 'Alice', description: 'Hi', avatar: null, jobTitle: null, company: null, location: null, pronouns: null }
    const m = profileMetadata(p, 'alice.test', 'https://img.test', 'https://me.alice.dev/', base)
    expect(m.alternates).toEqual({ canonical: 'https://me.alice.dev/' })
    expect(m.openGraph.url).toBe('https://me.alice.dev/')
    // No avatar: the default image.
    expect(m.openGraph.images).toEqual(['https://blueyvatar.com/logo.jpg'])
  })
})

describe('pricing metadata', () => {
  it('lists every tier from the pricing table', () => {
    const d = pricingDescription()
    expect(d).toContain('Free $0')
    expect(d).toContain('Plus $9/mo')
    expect(d).not.toContain('Pro')
    expect(d).toContain('Business $49/mo')
    expect(PRICING).toHaveLength(3)
  })
})

describe('personJsonLd', () => {
  const p: PublicProfile = {
    did: 'did:plc:secret', handle: 'alice.test', displayName: 'Alice', description: 'Builder </script><b>', avatar: { url: '/img/a/b/c/256.png' },
    jobTitle: 'Dev', company: 'Acme', location: 'Oslo', pronouns: 'she/her', timezone: 'Europe/Oslo',
    links: [{ label: 'Site', url: 'https://alice.test/' }, { label: 'Bad', url: 'http://insecure.test/' }],
    verifiedAccounts: [{ platform: 'github', uri: 'https://github.com/alice', hidden: false }, { platform: 'mastodon', uri: 'https://m.test/@a', hidden: true }],
  }
  const ld = personJsonLd(p, 'https://blueyvatar.com/p/alice.test', 'https://img.test/')
  it('leaves hidden verifiedAccounts and links out of sameAs (issue #291)', () => {
    const shown = applyHiddenSections({ ...p, hiddenSections: ['verifiedAccounts'] }) as unknown as PublicProfile
    expect(personJsonLd(shown, 'https://blueyvatar.com/p/alice.test', 'https://img.test/').sameAs).toEqual(['https://alice.test/'])
    const none = applyHiddenSections({ ...p, hiddenSections: ['verifiedAccounts', 'links'] }) as unknown as PublicProfile
    expect(personJsonLd(none, 'https://blueyvatar.com/p/alice.test', 'https://img.test/')).not.toHaveProperty('sameAs')
    expect((none.verifiedAccounts ?? []).length).toBe(0)
  })
  it('maps public fields', () => {
    expect(ld).toMatchObject({
      '@type': 'Person', name: 'Alice', alternateName: 'alice.test', url: 'https://blueyvatar.com/p/alice.test', jobTitle: 'Dev',
      worksFor: { name: 'Acme' }, homeLocation: { name: 'Oslo' }, image: 'https://img.test/img/a/b/c/256.png',
    })
    expect(ld.sameAs).toEqual(['https://alice.test/', 'https://github.com/alice'])
  })
  it('carries no DID, email data, time zone, or hidden accounts', () => {
    const s = JSON.stringify(ld)
    for (const bad of ['did:plc', 'secret', 'mail', 'hash', 'Europe/Oslo', 'm.test', 'insecure']) expect(s).not.toContain(bad)
  })
  it('cannot close the script tag', () => {
    expect(jsonLdString(ld)).not.toContain('</script>')
    expect(JSON.parse(jsonLdString(ld)).description).toBe('Builder </script><b>')
  })
})

describe('sitemap documents', () => {
  const profile = (i: number): SitemapProfile => ({ did: `did:plc:${i}`, handle: `u${i}.test`, updatedAt: new Date('2026-01-02T03:04:05Z') })
  const source = (rows: SitemapProfile[], hidden: string[] = [], known: [string, boolean][] = []): SitemapSource => ({
    count: async () => rows.length,
    page: async (limit, offset) => rows.slice(offset, offset + limit),
    stored: async (dids) => new Map<string, boolean>(known.filter(([did]) => dids.includes(did))),
    save: async () => {},
    check: async (did) => !hidden.includes(did),
  })
  it('lists static pages and profiles, escaping XML', () => {
    expect(urlsetXml([{ url: 'https://a.test/?a=1&b=2' }])).toContain('<loc>https://a.test/?a=1&amp;b=2</loc>')
    expect(sitemapIndexXml(['https://a.test/s.xml'])).toContain('<sitemapindex')
  })
  it('lists static pages and eligible profiles', async () => {
    const xml = await rootSitemap(source([profile(1), profile(2)]), base)
    for (const p of STATIC_PAGES) expect(xml).toContain(`<loc>${base}${p}</loc>`)
    expect(xml).toContain('<loc>https://blueyvatar.com/p/u1.test</loc>')
    expect(xml).toContain('<lastmod>2026-01-02T03:04:05.000Z</lastmod>')
  })
  it('drops accounts that carry the no-unauthenticated label or cannot be checked', async () => {
    const xml = await rootSitemap(source([profile(1), profile(2)], ['did:plc:2']), base)
    expect(xml).toContain('u1.test')
    expect(xml).not.toContain('u2.test')
    const results = await checkLabels(['did:plc:1', 'did:plc:2', 'did:plc:3'], async (d) => d !== 'did:plc:2', 2)
    expect(results.size).toBe(3)
    expect(results.get('did:plc:2')?.listed).toBe(false)
    expect((await checkLabels(['did:plc:1'], async () => true, 8, 0)).size).toBe(0)
  })
  it('shares one label lookup among concurrent checks of the same account', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ labels: [] }))
    const check = bskyLabelCheck(fetchImpl)
    expect(await Promise.all([check('did:plc:shared-lookup'), check('did:plc:shared-lookup')])).toEqual([true, true])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('reuses stored label results and saves only the fresh checks', async () => {
    const save = vi.fn(async () => {})
    const src: SitemapSource = { ...source([profile(1), profile(2)], ['did:plc:1', 'did:plc:2'], [['did:plc:1', true]]), save }
    const xml = await rootSitemap(src, base)
    expect(xml).toContain('u1.test')
    expect(xml).not.toContain('u2.test')
    expect(save).toHaveBeenCalledWith(new Map([['did:plc:2', { listed: false, checkedAt: expect.any(Date) }]]))
  })
  it('falls back to live checks when the stored results cannot be read', async () => {
    const src: SitemapSource = { ...source([profile(1), profile(2)], ['did:plc:2']), stored: async () => { throw new Error('db down') } }
    const xml = await rootSitemap(src, base)
    expect(xml).toContain('u1.test')
    expect(xml).not.toContain('u2.test')
    expect(reportError).toHaveBeenCalledWith(expect.any(String), expect.any(Error))
  })
  it('still serves the sitemap when saving the label checks fails', async () => {
    const src: SitemapSource = { ...source([profile(1)]), save: async () => { throw new Error('db down') } }
    const xml = await rootSitemap(src, base)
    expect(xml).toContain('u1.test')
    expect(reportError).toHaveBeenCalledWith(expect.any(String), expect.any(Error))
  })
  it('switches to a sitemap index past the URL limit and pages the profiles', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => profile(i))
    const src = source(rows)
    const idx = await rootSitemap(src, base, 3)
    expect(idx).toContain('<sitemapindex')
    expect(idx).toContain('/sitemap/static.xml')
    expect(idx).toContain('/sitemap/profiles/0.xml')
    expect(idx).toContain('/sitemap/profiles/2.xml')
    expect(idx).not.toContain('/sitemap/profiles/3.xml')
    const last = await profilesSitemap(src, base, 2, 3)
    expect(last.match(/<url>/g)).toHaveLength(1)
    expect(last).toContain('u6.test')
  })
  it('stays one urlset exactly at the limit', async () => {
    const xml = await rootSitemap(source([profile(1)]), base, STATIC_PAGES.length + 1)
    expect(xml).toContain('<urlset')
  })
})

describe.skipIf(!testDbUrl)('eligibleProfiles (Postgres)', () => {
  const pool = useSchema('seo', {
    migrations: ['0001_init', '0005_custom_domains'],
    setup: async (p) => {
      const add = async (did: string, handle: string | null, o: { active?: boolean; rules?: string; domain?: string; noProfile?: boolean } = {}) => {
        await p.query('INSERT INTO repos (did, handle, active) VALUES ($1, $2, $3)', [did, handle, o.active ?? true])
        if (!o.noProfile) await p.query(`INSERT INTO profiles (did, record) VALUES ($1, '{}')`, [did])
        if (o.rules) await p.query(`INSERT INTO visibility_rules (did, ${o.rules}) VALUES ($1, ${o.rules === 'domain_allowlist' ? `'{a.test}'` : 'true'})`, [did])
        if (o.domain) await p.query(`INSERT INTO custom_domains (did, hostname, cf_id, status) VALUES ($1, $2, 'cf', 'active')`, [did, `${handle}.example.com`])
      }
      await add('did:plc:ok', 'ok.test')
      await add('did:plc:hidden', 'hidden.test', { rules: 'hidden_profile' })
      await add('did:plc:keyed', 'keyed.test', { rules: 'keyed_only' })
      await add('did:plc:allow', 'allow.test', { rules: 'domain_allowlist' })
      await add('did:plc:down', 'down.test', { active: false })
      await add('did:plc:nohandle', null)
      await add('did:plc:noprofile', 'noprofile.test', { noProfile: true })
      await add('did:plc:custom', 'custom.test', { domain: 'x' })
      await p.query(`INSERT INTO repos (did, handle) VALUES ('did:plc:optout', 'optout.test')`)
      await p.query(`INSERT INTO profiles (did, record) VALUES ('did:plc:optout', '{}')`)
      await p.query(`INSERT INTO visibility_rules (did, email_lookup_opt_out) VALUES ('did:plc:optout', true)`)
    },
  })
  it('lists only public, active profiles with a handle', async () => {
    const rows = await eligibleProfiles(pool)
    // An email-lookup opt-out only affects hash lookups, so that profile stays listed.
    expect(rows.map((r) => r.handle)).toEqual(['ok.test', 'optout.test'])
    expect(await countEligibleProfiles(pool)).toBe(2)
  })
  it('pages in a stable order', async () => {
    expect((await eligibleProfiles(pool, 1, 1)).map((r) => r.handle)).toEqual(['optout.test'])
  })
})

describe.skipIf(!testDbUrl)('sitemap label checks (Postgres)', () => {
  const pool = useSchema('label_checks', { migrations: ['0052_sitemap_label_checks'] })
  it('returns stored results only within their TTL and overwrites them on save', async () => {
    const at = new Date()
    await saveLabelChecks(pool, new Map([['did:plc:listed', { listed: true, checkedAt: at }], ['did:plc:hidden', { listed: false, checkedAt: at }], ['did:plc:old', { listed: true, checkedAt: at }]]))
    await pool.query(`UPDATE sitemap_label_checks SET checked_at = now() - interval '11 minutes' WHERE did = 'did:plc:hidden'`)
    await pool.query(`UPDATE sitemap_label_checks SET checked_at = now() - interval '7 hours' WHERE did = 'did:plc:old'`)
    expect(await storedLabelChecks(pool, ['did:plc:listed', 'did:plc:hidden', 'did:plc:old', 'did:plc:none'])).toEqual(new Map([['did:plc:listed', true]]))
    await saveLabelChecks(pool, new Map([['did:plc:listed', { listed: false, checkedAt: new Date() }]]))
    expect(await storedLabelChecks(pool, ['did:plc:listed'])).toEqual(new Map([['did:plc:listed', false]]))
  })
  it('keeps a newer stored check when an older check is saved later', async () => {
    const now = Date.now()
    await saveLabelChecks(pool, new Map([['did:plc:race', { listed: false, checkedAt: new Date(now) }]]))
    await saveLabelChecks(pool, new Map([['did:plc:race', { listed: true, checkedAt: new Date(now - 60_000) }]]))
    expect(await storedLabelChecks(pool, ['did:plc:race'])).toEqual(new Map([['did:plc:race', false]]))
  })
})
