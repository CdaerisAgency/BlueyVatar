import { DEFAULT_SETTINGS } from '@blueyvatar/core/settings'
import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkEntitlement, UnknownKeyCache } from './entitlement.js'
import { hashApiKey, PgAlertLedger, PgIndexStore, PgLicenseStore, PgRateLimiter, PgUsageMeter } from './pg-store.js'

// Runs against a real Postgres when TEST_DATABASE_URL is set; each run uses a throwaway schema.
const url = process.env.TEST_DATABASE_URL
const migrationsDir = new URL('../../../db/migrations/', import.meta.url)
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, migrationsDir), 'utf8'))
const schema =`t_delivery_${process.pid}_${Date.now()}`
const DID = 'did:plc:alice'
const HASH = 'a'.repeat(64)

describe.skipIf(!url)('postgres stores', () => {
  let pool: pg.Pool

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: url })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    await admin.end()
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
    for (const sql of migrations) await pool.query(sql)
  }, 60_000)

  afterAll(async () => {
    await pool?.query(`DROP SCHEMA ${schema} CASCADE`)
    await pool?.end()
  }, 60_000)

  it('looks up email hashes and honors the opt-out', async () => {
    const index = new PgIndexStore(pool)
    await pool.query(`INSERT INTO email_links (email_hash, did, method) VALUES ($1, $2, 'code')`, [HASH, DID])
    expect(await index.didForEmailHash(HASH)).toBe(DID)
    expect(await index.visibility(DID)).toEqual({ keyedOnly: false, domainAllowlist: [], hiddenProfile: false, emailLookupOptOut: false })
    await pool.query(`INSERT INTO visibility_rules (did, domain_allowlist, email_lookup_opt_out) VALUES ($1, '{example.com}', true)`, [DID])
    expect(await index.didForEmailHash(HASH)).toBeNull()
    expect((await index.visibility(DID)).domainAllowlist).toEqual(['example.com'])
  })

  it('searches attested, non-hidden claims by exact account', async () => {
    const index = new PgIndexStore(pool)
    const claim = async (did: string, rkey: string, platform: string, uri: string, o: { hidden?: boolean; result?: string; attestedUri?: string | null } = {}) => {
      await pool.query(`INSERT INTO claims (did, rkey, platform, uri, record) VALUES ($1, $2, $3, $4, $5)`, [did, rkey, platform, uri, JSON.stringify({ platform, uri, ...(o.hidden ? { hidden: true } : {}) })])
      if (o.result !== 'none') {
        await pool.query(
          `INSERT INTO attestations (uri, cid, claim_did, claim_rkey, claim_cid, result, claim_uri) VALUES ($1, 'c', $2, $3, 'cc', $4, $5)`,
          [`at://svc/att/${did}/${rkey}`, did, rkey, o.result ?? 'verified', o.attestedUri === undefined ? uri : o.attestedUri],
        )
      }
    }
    await claim('did:plc:s1', 'r1', 'github', 'https://github.com/Search-Me')
    await claim('did:plc:s2', 'r1', 'github', 'https://github.com/search-me', { hidden: true })
    await claim('did:plc:s3', 'r1', 'github', 'https://github.com/search-me', { result: 'none' })
    await claim('did:plc:s4', 'r1', 'github', 'https://github.com/search-me', { result: 'failed' })
    await claim('did:plc:s5', 'r1', 'github', 'https://github.com/search-me', { attestedUri: 'https://github.com/other' })
    await claim('did:plc:s6', 'r1', 'x', 'https://x.com/search-me')
    await claim('did:plc:s7', 'r1', 'youtube', 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv')
    const gh = [{ platform: 'github', uri: 'https://github.com/search-me', ci: true }]
    expect(await index.searchVerifiedAccounts(gh, 10, 0)).toEqual([{ did: 'did:plc:s1', platform: 'github', uri: 'https://github.com/Search-Me' }])
    expect(await index.searchVerifiedAccounts([...gh, { platform: 'x', uri: 'https://x.com/search-me', ci: true }], 10, 0)).toHaveLength(2)
    expect(await index.searchVerifiedAccounts([{ platform: 'github', uri: 'https://github.com/search', ci: true }], 10, 0)).toEqual([])
    expect(await index.searchVerifiedAccounts([{ platform: 'github', uri: 'https://github.com/search-m%', ci: true }], 10, 0)).toEqual([])
    expect(await index.searchVerifiedAccounts([{ platform: 'github', uri: 'https://github.com/search-me', ci: false }], 10, 0)).toEqual([])
    const yt = (id: string) => [{ platform: 'youtube', uri: `https://www.youtube.com/channel/${id}`, ci: false }]
    expect(await index.searchVerifiedAccounts(yt('UCabcdefghijklmnopqrstuv'), 10, 0)).toHaveLength(1)
    expect(await index.searchVerifiedAccounts(yt('UCABCDEFGHIJKLMNOPQRSTUV'), 10, 0)).toEqual([])
    expect(await index.searchVerifiedAccounts([], 10, 0)).toEqual([])
    expect(await index.searchVerifiedAccounts([...gh, { platform: 'x', uri: 'https://x.com/search-me', ci: true }], 1, 1)).toEqual([{ did: 'did:plc:s6', platform: 'x', uri: 'https://x.com/search-me' }])
  })

  it('applies case folding per query in one search and never matches across platforms', async () => {
    const index = new PgIndexStore(pool)
    // The exact query misses the cased uri and the folded query finds only its own platform's claim.
    expect(await index.searchVerifiedAccounts([
      { platform: 'github', uri: 'https://github.com/search-me', ci: false },
      { platform: 'x', uri: 'https://x.com/SEARCH-ME', ci: true },
    ], 10, 0)).toEqual([{ did: 'did:plc:s6', platform: 'x', uri: 'https://x.com/search-me' }])
    expect(await index.searchVerifiedAccounts([{ platform: 'x', uri: 'https://github.com/search-me', ci: true }], 10, 0)).toEqual([])
  })

  it('looks up MD5 hashes only for links that stored one, with the same opt-out', async () => {
    const index = new PgIndexStore(pool)
    const sha = 'b'.repeat(64)
    const md5 = 'c'.repeat(32)
    const did = 'did:plc:bob'
    await pool.query(`INSERT INTO email_links (email_hash, did, method) VALUES ($1, $2, 'code')`, [sha, did])
    // A link made before migration 0006 has no MD5, so only its SHA256 resolves.
    expect(await index.didForEmailHash(md5)).toBeNull()
    expect(await index.didForEmailHash(sha)).toBe(did)
    await pool.query(`UPDATE email_links SET email_md5 = $2 WHERE email_hash = $1`, [sha, md5])
    expect(await index.didForEmailHash(md5)).toBe(did)
    expect(await index.didForEmailHash(md5.toUpperCase())).toBe(did)
    await pool.query(`INSERT INTO visibility_rules (did, email_lookup_opt_out) VALUES ($1, true)`, [did])
    expect(await index.didForEmailHash(md5)).toBeNull()
    expect(await index.didForEmailHash(sha)).toBeNull()
  })

  it('applies migration 0006 twice and rejects a malformed or duplicate MD5', async () => {
    await pool.query(readFileSync(new URL('../../../db/migrations/0006_email_md5.sql', import.meta.url), 'utf8'))
    await expect(pool.query(`INSERT INTO email_links (email_hash, did, method, email_md5) VALUES ($1, 'did:plc:x', 'code', 'nothex')`, ['d'.repeat(64)])).rejects.toThrow()
    await pool.query(`INSERT INTO email_links (email_hash, did, method, email_md5) VALUES ($1, 'did:plc:x', 'code', $2)`, ['d'.repeat(64), 'e'.repeat(32)])
    await expect(pool.query(`INSERT INTO email_links (email_hash, did, method, email_md5) VALUES ($1, 'did:plc:y', 'code', $2)`, ['f'.repeat(64), 'e'.repeat(32)])).rejects.toThrow()
  })

  it('reads images, repo status, and blocks', async () => {
    const index = new PgIndexStore(pool)
    await pool.query(
      `INSERT INTO images (did, rkey, cid, mime_type, rating, is_default, created_at)
            VALUES ($1, 'r1', 'bafyone', 'image/png', 'pg', true, '2026-01-01T00:00:00Z')`,
      [DID],
    )
    expect(await index.serviceImages(DID)).toEqual([
      { rkey: 'r1', cid: 'bafyone', mimeType: 'image/png', rating: 'pg', isDefault: true, purpose: 'avatar', caption: null, sort: null, crop: null, createdAt: '2026-01-01T00:00:00.000Z' },
    ])
    expect(await index.isRepoActive(DID)).toBe(true)
    await pool.query(`INSERT INTO repos (did, active, status) VALUES ($1, false, 'takendown')`, [DID])
    expect(await index.isRepoActive(DID)).toBe(false)
    expect(await index.isBlocked(DID, 'bafyone')).toBe(false)
    await pool.query(`INSERT INTO blocked_images (did, cid) VALUES ($1, 'bafyone')`, [DID])
    expect(await index.isBlocked(DID, 'bafyone')).toBe(true)
    await pool.query(`UPDATE blocked_images SET unblocked_at = now() WHERE did = $1`, [DID])
    expect(await index.isBlocked(DID, 'bafyone')).toBe(false)
  })

  it('returns only the active blocks among the requested CIDs', async () => {
    const index = new PgIndexStore(pool)
    const did = 'did:plc:blocker'
    await pool.query(`INSERT INTO blocked_images (did, cid) VALUES ($1, 'bafyhit'), ($1, 'bafygone')`, [did])
    await pool.query(`UPDATE blocked_images SET unblocked_at = now() WHERE did = $1 AND cid = 'bafygone'`, [did])
    expect(await index.blockedAmong(did, ['bafyhit', 'bafygone', 'bafymiss'])).toEqual(new Set(['bafyhit']))
    expect(await index.blockedAmong(did, [])).toEqual(new Set())
  })

  it('reads the crop saved with an image and treats a missing or partial crop as the center crop', async () => {
    const index = new PgIndexStore(pool)
    const did = 'did:plc:cropper'
    const ins = (rkey: string, cid: string, crop: [number | null, number | null, number | null]) =>
      pool.query(
        `INSERT INTO images (did, rkey, cid, mime_type, rating, created_at, crop_x, crop_y, crop_size) VALUES ($1, $2, $3, 'image/png', 'g', now(), $4, $5, $6)`,
        [did, rkey, cid, ...crop],
      )
    await ins('c1', 'bafycropped', [1000, 2500, 6000])
    await ins('c2', 'bafyplain', [null, null, null])
    expect(await index.imageCrop(did, 'bafycropped')).toEqual({ x: 1000, y: 2500, size: 6000 })
    expect((await index.serviceImages(did)).find((i) => i.cid === 'bafycropped')?.crop).toEqual({ x: 1000, y: 2500, size: 6000 })
    expect(await index.imageCrop(did, 'bafyplain')).toBeNull()
    expect(await index.imageCrop(did, 'bafyunknown')).toBeNull()
    await expect(ins('c3', 'bafybad', [1, null, 5])).rejects.toThrow()
    await expect(ins('c4', 'bafybad2', [0, 0, 10001])).rejects.toThrow()
  })

  it('hasPlusSubscription follows status and the past-due grace period', async () => {
    const index = new PgIndexStore(pool)
    const did = 'did:plc:plussub'
    const t0 = new Date('2026-11-01T00:00:00Z')
    const day = 86_400_000
    await pool.query(`INSERT INTO licenses (license_id, owner, tier) VALUES ('lic_plus', $1, 'free')`, [did])
    const put = (status: string, pastDue: Date | null, tier = 'plus') =>
      pool.query(
        `INSERT INTO subscriptions (stripe_subscription_id, stripe_customer_id, did, license_id, price_id, tier, status, past_due_since, last_event_at)
              VALUES ('sub_plus', 'cus_plus', $1, 'lic_plus', 'price_plus', $4, $2, $3, now())
         ON CONFLICT (stripe_subscription_id) DO UPDATE SET status = EXCLUDED.status, past_due_since = EXCLUDED.past_due_since, tier = EXCLUDED.tier`,
        [did, status, pastDue, tier],
      )
    expect(await index.hasPlusSubscription(did, t0)).toBe(false)
    await put('active', null)
    expect(await index.hasPlusSubscription(did, t0)).toBe(true)
    await put('past_due', t0)
    expect(await index.hasPlusSubscription(did, new Date(t0.getTime() + 6 * day))).toBe(true)
    expect(await index.hasPlusSubscription(did, new Date(t0.getTime() + 8 * day))).toBe(false)
    await put('canceled', null)
    expect(await index.hasPlusSubscription(did, t0)).toBe(false)
  })

  it('keeps gallery images out of avatar reads and orders them by sort, unset last, then newest', async () => {
    const index = new PgIndexStore(pool)
    const did = 'did:plc:gal'
    const ins = (rkey: string, purpose: string, sort: number | null, at: string) =>
      pool.query(
        `INSERT INTO images (did, rkey, cid, mime_type, rating, purpose, caption, sort, created_at)
              VALUES ($1, $2, $3, 'image/png', 'g', $4, $5, $6, $7)`,
        [did, rkey, `cid-${rkey}`, purpose, `cap ${rkey}`, sort, at],
      )
    await ins('av', 'avatar', null, '2026-01-01T00:00:00Z')
    await ins('g-old', 'gallery', null, '2026-01-02T00:00:00Z')
    await ins('g-new', 'gallery', null, '2026-01-03T00:00:00Z')
    await ins('g-two', 'gallery', 2, '2026-01-01T00:00:00Z')
    await ins('g-one', 'gallery', 1, '2026-01-01T00:00:00Z')
    expect((await index.serviceImages(did)).map((i) => i.rkey)).toEqual(['av'])
    expect((await index.galleryImages(did)).map((i) => i.rkey)).toEqual(['g-one', 'g-two', 'g-new', 'g-old'])
    expect((await index.galleryImages(did))[0]).toMatchObject({ caption: 'cap g-one', sort: 1, purpose: 'gallery' })
  })

  it('finds keys by SHA256 and ignores revoked keys', async () => {
    const licenses = new PgLicenseStore(pool)
    const raw = 'pk_test_123456'
    await pool.query(`INSERT INTO licenses (license_id, owner, tier) VALUES ('lic1', $1, 'plus')`, [DID])
    await pool.query(
      `INSERT INTO api_keys (key_hash, prefix, license_id, kind, domains) VALUES ($1, 'pk_test', 'lic1', 'publishable', '{*.example.com}')`,
      [hashApiKey(raw)],
    )
    const found = await licenses.findKey(raw)
    expect(found?.license).toEqual({ licenseId: 'lic1', owner: DID, tier: 'plus', status: 'active' })
    expect(found?.key).toEqual({ key: raw, kind: 'publishable', licenseId: 'lic1', domains: ['*.example.com'], expiresAt: null })
    expect(await licenses.findKey('pk_other')).toBeNull()
    await pool.query(`UPDATE api_keys SET revoked_at = now()`)
    expect(await licenses.findKey(raw)).toBeNull()
  })

  it('migration 0036 runs twice, and 0051 converts a stored pro license to plus and then rejects pro', async () => {
    const licenses = new PgLicenseStore(pool)
    const migrate = (f: string) => readFileSync(new URL(`../../../db/migrations/${f}.sql`, import.meta.url), 'utf8')
    // 0036 re-allows 'pro' for old instances that still write it during a rolling deploy.
    await pool.query(migrate('0036_license_tier_plus'))
    await pool.query(migrate('0036_license_tier_plus'))
    await pool.query(`INSERT INTO licenses (license_id, owner, tier) VALUES ('lic_old_pro', 'did:plc:oldpro', 'pro')`)
    await pool.query(`INSERT INTO api_keys (key_hash, prefix, license_id, kind) VALUES ($1, 'sk_old', 'lic_old_pro', 'secret')`, [hashApiKey('sk_oldpro_1')])
    // Old instances still mirror 'pro' subscriptions before 0051, so the test re-allows it on subscriptions too.
    await pool.query(`ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_tier_check`)
    await pool.query(`ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_tier_check CHECK (tier IN ('pro', 'business', 'plus'))`)
    await pool.query(`INSERT INTO subscriptions (stripe_subscription_id, stripe_customer_id, did, license_id, price_id, tier, status, last_event_at) VALUES ('sub_old_pro', 'cus_old_pro', 'did:plc:oldpro', 'lic_old_pro', 'price', 'pro', 'active', now())`)
    expect((await licenses.findKey('sk_oldpro_1'))?.license).toMatchObject({ licenseId: 'lic_old_pro', tier: 'plus' })
    await pool.query(migrate('0051_retire_pro_tier'))
    expect((await pool.query(`SELECT tier FROM licenses WHERE license_id = 'lic_old_pro'`)).rows[0].tier).toBe('plus')
    expect((await pool.query(`SELECT tier FROM subscriptions WHERE stripe_subscription_id = 'sub_old_pro'`)).rows[0].tier).toBe('plus')
    expect((await licenses.findKey('sk_oldpro_1'))?.license).toMatchObject({ tier: 'plus' })
    await expect(pool.query(`INSERT INTO licenses (license_id, owner, tier) VALUES ('lic_bad', 'did:plc:bad', 'pro')`)).rejects.toThrow()
    await expect(pool.query(`INSERT INTO licenses (license_id, owner, tier) VALUES ('lic_bad', 'did:plc:bad', 'gold')`)).rejects.toThrow()
    await expect(pool.query(`INSERT INTO subscriptions (stripe_subscription_id, stripe_customer_id, did, license_id, price_id, tier, status, last_event_at) VALUES ('sub_bad', 'cus_bad', 'did:plc:oldpro', 'lic_old_pro', 'price', 'pro', 'active', now())`)).rejects.toThrow(/subscriptions_tier_check/)
    await pool.query(`DELETE FROM subscriptions WHERE stripe_subscription_id = 'sub_old_pro'`)
    await pool.query(`DELETE FROM licenses WHERE license_id = 'lic_old_pro'`)
  })

  it('serves a past-due license at its paid tier during grace, then at Free, and still serves it (spec section 12)', async () => {
    const licenses = new PgLicenseStore(pool)
    const raw = 'pk_pastdue_1'
    await pool.query(`INSERT INTO licenses (license_id, owner, tier, status, grace_ends_at) VALUES ('lic_pd', 'did:plc:pd', 'business', 'past_due', now() + interval '1 day')`)
    await pool.query(`INSERT INTO api_keys (key_hash, prefix, license_id, kind) VALUES ($1, 'pk_past', 'lic_pd', 'publishable')`, [hashApiKey(raw)])
    expect((await licenses.findKey(raw))?.license).toMatchObject({ tier: 'business', status: 'past_due' })
    const info = { headerKey: undefined, tokenParam: raw, origin: undefined, referer: undefined, clientIp: '1.1.1.1' }
    const limiter = new PgRateLimiter(pool)
    expect(await checkEntitlement(info, licenses, limiter, DEFAULT_SETTINGS, new UnknownKeyCache())).toMatchObject({ ok: true, tier: 'business' })
    await pool.query(`UPDATE licenses SET grace_ends_at = now() - interval '1 second' WHERE license_id = 'lic_pd'`)
    expect((await licenses.findKey(raw))?.license.tier).toBe('free')
    expect(await checkEntitlement(info, licenses, limiter, DEFAULT_SETTINGS, new UnknownKeyCache())).toMatchObject({ ok: true, tier: 'free' })
  })

  it('counts rate windows and resets expired ones', async () => {
    const limiter = new PgRateLimiter(pool)
    const a = await limiter.hit('ip:1', 2, 60)
    const b = await limiter.hit('ip:1', 2, 60)
    const c = await limiter.hit('ip:1', 2, 60)
    expect([a.remaining, b.remaining, c.remaining]).toEqual([1, 0, 0])
    expect([a.exceeded, b.exceeded, c.exceeded]).toEqual([false, false, true])
    expect(a.reset).toBeGreaterThan(Date.now() / 1000)
    await pool.query(`UPDATE rate_windows SET reset_at = now() - interval '1 second'`)
    expect((await limiter.hit('ip:1', 2, 60)).remaining).toBe(1)
  })

  it('adds a batched increment to a rate window in one write', async () => {
    const limiter = new PgRateLimiter(pool)
    expect((await limiter.hit('ip:batch', 10, 60, 4)).remaining).toBe(6)
    expect((await limiter.hit('ip:batch', 10, 60, 7)).exceeded).toBe(true)
    await pool.query(`UPDATE rate_windows SET reset_at = now() - interval '1 second'`)
    expect((await limiter.hit('ip:batch', 10, 60, 3)).remaining).toBe(7)
  })

  it('adds to monthly usage counters', async () => {
    const usage = new PgUsageMeter(pool)
    expect(await usage.add('lic1', 'origin_resolution')).toBe(1)
    expect(await usage.add('lic1', 'origin_resolution', 4)).toBe(5)
    const { rows } = await pool.query(`SELECT count FROM usage_counters WHERE license_id = 'lic1' AND meter = 'origin_resolution'`)
    expect(rows.map((r) => Number(r.count))).toEqual([5])
  })

  it('records day rows for origin resolutions and profile JSON, and reads them back', async () => {
    const usage = new PgUsageMeter(pool)
    await pool.query(`INSERT INTO licenses (license_id, owner, tier) VALUES ('licd', 'did:plc:d', 'plus')`)
    await usage.add('licd', 'origin_resolution', 2)
    await usage.add('licd', 'origin_resolution')
    await usage.add('licd', 'profile_json')
    await usage.add('licd', 'transform', 5)
    const today = new Date().toISOString().slice(0, 10)
    const period = `${today.slice(0, 7)}-01`
    const snap = await usage.read('licd', [period], [today, '2000-01-01'])
    expect(Object.fromEntries(snap.monthly)).toEqual({ [`${period}|origin_resolution`]: 3, [`${period}|profile_json`]: 1, [`${period}|transform`]: 5 })
    expect(Object.fromEntries(snap.daily)).toEqual({ [`${today}|origin_resolution`]: 3, [`${today}|profile_json`]: 1 })
    expect(await usage.read('licd', [], [])).toEqual({ monthly: new Map(), daily: new Map() })
    await pool.query(`DELETE FROM licenses WHERE license_id = 'licd'`)
    expect((await pool.query(`SELECT count(*)::int AS c FROM usage_daily WHERE license_id = 'licd'`)).rows[0].c).toBe(0)
  })

  it('upserts keyed profile JSON calls into one daily row per DID', async () => {
    const usage = new PgUsageMeter(pool)
    await Promise.all([usage.addProfileCall(DID), usage.addProfileCall(DID), usage.addProfileCall(DID)])
    const { rows } = await pool.query(`SELECT views, json_calls FROM profile_view_counters WHERE did = $1`, [DID])
    expect(rows.map((r) => [Number(r.views), Number(r.json_calls)])).toEqual([[0, 3]])
  })

  it('tracks service costs per DID and claims each alert once', async () => {
    const usage = new PgUsageMeter(pool)
    await usage.addService(DID, 'transform')
    await usage.addService(DID, 'bytes_delivered', 10)
    await usage.addService(DID, 'bytes_delivered', 5)
    const { rows } = await pool.query(`SELECT meter, count FROM service_usage_counters WHERE did = $1 ORDER BY meter`, [DID])
    expect(rows.map((r) => [r.meter, Number(r.count)])).toEqual([['bytes_delivered', 15], ['transform', 1]])
    const ledger = new PgAlertLedger(pool)
    expect(await ledger.claim('lic1', '2026-11-01', 80)).toBe(true)
    expect(await ledger.claim('lic1', '2026-11-01', 80)).toBe(false)
    expect(await ledger.claim('lic1', '2026-11-01', 100)).toBe(true)
  })
})
