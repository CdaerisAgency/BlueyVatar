import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { imagePath, WARM_SIZES } from '@blueyvatar/core'
import { CacheWarmer } from './warm.js'
import {
  AWAY_END_SQL, CALENDAR_SQL, CID_SQL, DEFAULT_NEXT_LOOK_CONFIG, JITTER_MAX_SECONDS, jitterMs, nextLookConfigFromEnv,
  runNextLookWarm, warmAt, warmNextLookJob,
} from './warm-next-look.js'
import { predictCalendar, type CalendarRow } from '@blueyvatar/core/schedule-predict'

const NOW = new Date('2026-12-04T04:55:00Z')
const MIN = 60_000
const cfg = DEFAULT_NEXT_LOOK_CONFIG

/** 2026-12-05 is a Saturday (weekday 6). */
const calRow = (over: Partial<CalendarRow> = {}): CalendarRow => ({
  did: 'did:plc:cal',
  schedule: { dates: [], weekly: [{ weekday: 6, image: 'sat' }] },
  holidays: { country: '', region: '', picks: [] },
  timezone: 'UTC',
  next_change_at: new Date('2026-12-05T00:00:00Z'),
  applied_image: null,
  applied_default: null,
  prev_default: null,
  prev_look_source: null,
  frame_image_rkey: null,
  away_image_rkey: null,
  away_state: 'off',
  away_end_at: null,
  default_rkey: 'main',
  rkeys: ['main', 'sat'],
  ...over,
})

type Rows = { calendar?: CalendarRow[]; away?: { did: string; away_end_at: Date; away_prev_default_rkey: string }[]; cids?: Record<string, string> }

/** Routes each query by its SQL text. `cids` maps `did|rkey` to a blob CID; missing means not found or blocked. */
function fakePool(rows: Rows) {
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql === CALENDAR_SQL) return { rows: rows.calendar ?? [] }
    if (sql === AWAY_END_SQL) return { rows: rows.away ?? [] }
    if (sql === CID_SQL) {
      const cid = rows.cids?.[`${params[0]}|${params[1]}`]
      return { rows: cid ? [{ cid }] : [] }
    }
    throw new Error('unexpected query')
  })
  return { pool: { query } as unknown as pg.Pool, query }
}

/** A time at which the warm for this did and flip is due. */
const dueAt = (did: string, flipAt: Date) => new Date(warmAt(did, flipAt, cfg))

describe('jitter', () => {
  it('is deterministic per DID and within 0 to 300 seconds', () => {
    expect(jitterMs('did:plc:abc')).toBe(jitterMs('did:plc:abc'))
    const seen = new Set<number>()
    for (let i = 0; i < 500; i++) {
      const j = jitterMs(`did:plc:${i}`)
      expect(j).toBeGreaterThanOrEqual(0)
      expect(j).toBeLessThanOrEqual(JITTER_MAX_SECONDS * 1000)
      expect(j % 1000).toBe(0)
      seen.add(j)
    }
    expect(seen.size).toBeGreaterThan(100)
  })
  it('always lands the warm before the flip, at least one job interval early', () => {
    const flip = new Date('2026-12-05T00:00:00Z')
    for (let i = 0; i < 200; i++) {
      const at = warmAt(`did:plc:${i}`, flip, cfg)
      expect(at).toBeGreaterThanOrEqual(flip.getTime() - cfg.leadMs)
      expect(at).toBeLessThanOrEqual(flip.getTime() - MIN)
    }
  })
})

describe('config', () => {
  it('has safe defaults and holds lead between the jitter floor and the window', () => {
    expect(nextLookConfigFromEnv({})).toEqual(cfg)
    expect(nextLookConfigFromEnv({ WARM_NEXT_LOOK_LEAD_SECONDS: '10' }).leadMs).toBe(360_000)
    expect(nextLookConfigFromEnv({ WARM_NEXT_LOOK_LEAD_SECONDS: '900', WARM_NEXT_LOOK_WINDOW_SECONDS: '600' })).toMatchObject({ leadMs: 900_000, windowMs: 900_000 })
    expect(nextLookConfigFromEnv({ WARM_NEXT_LOOK_BATCH: 'x', WARM_NEXT_LOOK_WINDOW_SECONDS: '-5' })).toEqual(cfg)
  })
})

describe('predictCalendar', () => {
  it('picks the entry image for the local day at the flip', () => {
    expect(predictCalendar(calRow())).toBe('sat')
  })
  it('uses the owner time zone, not UTC', () => {
    // 2026-12-05T05:00Z is local midnight Saturday in New York; 2026-12-05T00:00Z is still Friday there.
    expect(predictCalendar(calRow({ timezone: 'America/New_York', next_change_at: new Date('2026-12-05T05:00:00Z') }))).toBe('sat')
    expect(predictCalendar(calRow({ timezone: 'America/New_York' }))).toBeNull()
  })
  it('skips a recheck that changes nothing', () => {
    expect(predictCalendar(calRow({ applied_image: 'sat', applied_default: 'sat', default_rkey: 'sat' }))).toBeNull()
  })
  it('skips while a frame look is in force (the render is made at flip time)', () => {
    expect(predictCalendar(calRow({ frame_image_rkey: 'framed', default_rkey: 'framed', rkeys: ['main', 'sat', 'framed'] }))).toBeNull()
  })
  it('skips when out-of-office is still on at the flip', () => {
    expect(predictCalendar(calRow({ away_state: 'active', away_end_at: new Date('2026-12-06T00:00:00Z') }))).toBeNull()
  })
  it('predicts the weekly entry on a day no picked holiday covers', () => {
    const holidays = { country: 'US', region: '', picks: [{ id: 'christmas-day', image: 'sat', daysBefore: 0, daysAfter: 0 }] }
    expect(predictCalendar(calRow({ holidays }))).toBe('sat')
  })
  it('predicts the weekly entry when the holiday data has no occurrences for the pick', () => {
    const holidays = { country: 'US', region: '', picks: [{ id: 'not-a-holiday', image: 'xmas', daysBefore: 14, daysAfter: 14 }] }
    expect(predictCalendar(calRow({ holidays, rkeys: ['main', 'sat', 'xmas'] }))).toBe('sat')
  })
  it('skips an entry whose image is gone or is a render', () => {
    expect(predictCalendar(calRow({ rkeys: ['main'] }))).toBeNull()
    expect(predictCalendar(calRow({ away_image_rkey: 'sat' }))).toBeNull()
  })
  it('predicts the restore of the previous default when no entry applies', () => {
    const restore = { schedule: { dates: [], weekly: [] }, applied_image: 'fri', applied_default: 'fri', default_rkey: 'fri', prev_default: 'main', rkeys: ['main', 'fri'] }
    expect(predictCalendar(calRow(restore))).toBe('main')
    expect(predictCalendar(calRow({ ...restore, default_rkey: 'other' }))).toBeNull()
    expect(predictCalendar(calRow({ ...restore, prev_look_source: 'main', frame_image_rkey: 'framed' }))).toBeNull()
  })
  it('skips an invalid time zone', () => {
    expect(predictCalendar(calRow({ timezone: 'Not/AZone' }))).toBeNull()
  })
})

/** 2026-12-25 (US Christmas Day) is a Friday. Holiday dates come from the real data in @blueyvatar/core/holiday-data. */
describe('predictCalendar with holiday picks', () => {
  const XMAS = new Date('2026-12-25T00:00:00Z')
  const pick = (over: Partial<{ id: string; image: string; daysBefore: number; daysAfter: number }> = {}) =>
    ({ id: 'christmas-day', image: 'xmas', daysBefore: 0, daysAfter: 0, ...over })
  const hol = (...picks: ReturnType<typeof pick>[]) => ({ country: 'US', region: '', picks })
  const xRow = (over: Partial<CalendarRow> = {}) => calRow({ next_change_at: XMAS, holidays: hol(pick()), rkeys: ['main', 'sat', 'xmas'], ...over })

  it('predicts the picked holiday image on the holiday', () => {
    expect(predictCalendar(xRow())).toBe('xmas')
  })
  it('a holiday outranks a weekly entry, and a date entry outranks a holiday', () => {
    const weekly = { dates: [], weekly: [{ weekday: 5, image: 'fri' }] }
    expect(predictCalendar(xRow({ schedule: weekly, rkeys: ['main', 'fri', 'xmas'] }))).toBe('xmas')
    const dated = { dates: [{ date: '2026-12-25', image: 'main2' }], weekly: [] }
    expect(predictCalendar(xRow({ schedule: dated, rkeys: ['main', 'main2', 'xmas'] }))).toBe('main2')
  })
  it('covers the days before and after, and not one day more', () => {
    const holidays = hol(pick({ daysBefore: 2, daysAfter: 1 }))
    const schedule = { dates: [], weekly: [{ weekday: 2, image: 'tue' }, { weekday: 6, image: 'sat' }] }
    const at = (d: string) => predictCalendar(xRow({ holidays, schedule, next_change_at: new Date(`${d}T00:00:00Z`), rkeys: ['main', 'tue', 'sat', 'xmas'] }))
    expect(at('2026-12-22')).toBe('tue')
    expect(at('2026-12-23')).toBe('xmas')
    expect(at('2026-12-26')).toBe('xmas')
    // 2026-12-27 is a Sunday with no weekly entry and nothing applied: no change.
    expect(at('2026-12-27')).toBeNull()
  })
  it('uses the owner time zone for the holiday date', () => {
    // 2026-12-25T05:00Z is local midnight in New York; 2026-12-25T00:00Z is still Christmas Eve there.
    expect(predictCalendar(xRow({ timezone: 'America/New_York', next_change_at: new Date('2026-12-25T05:00:00Z') }))).toBe('xmas')
    expect(predictCalendar(xRow({ timezone: 'America/New_York' }))).toBeNull()
    // 2026-12-24T11:00Z is already midnight on the 25th in Auckland (UTC+13).
    expect(predictCalendar(xRow({ timezone: 'Pacific/Auckland', next_change_at: new Date('2026-12-24T11:00:00Z') }))).toBe('xmas')
  })
  it('resolves observance picks from the core tables', () => {
    // Diwali 2026 is 2026-11-08 in packages/core/src/observances.ts.
    const holidays = hol(pick({ id: 'obs-diwali', image: 'lamp' }))
    expect(predictCalendar(xRow({ holidays, next_change_at: new Date('2026-11-08T00:00:00Z'), rkeys: ['main', 'lamp'] }))).toBe('lamp')
  })
  it('skips a holiday whose image is gone or is a render, as the tick does (no fall-through to the weekly entry)', () => {
    const schedule = { dates: [], weekly: [{ weekday: 5, image: 'fri' }] }
    expect(predictCalendar(xRow({ schedule, rkeys: ['main', 'fri'] }))).toBeNull()
    expect(predictCalendar(xRow({ schedule, away_image_rkey: 'xmas', rkeys: ['main', 'fri', 'xmas'] }))).toBeNull()
  })
  it('ignores picks without a country', () => {
    const schedule = { dates: [], weekly: [{ weekday: 5, image: 'fri' }] }
    expect(predictCalendar(xRow({ schedule, holidays: { country: '', region: '', picks: [pick()] }, rkeys: ['main', 'fri', 'xmas'] }))).toBe('fri')
  })
  it('predicts the restore of the previous default when the holiday ends', () => {
    const restore = { applied_image: 'xmas', applied_default: 'xmas', default_rkey: 'xmas', prev_default: 'main', rkeys: ['main', 'xmas'] }
    // 2026-12-27 is a Sunday: no weekly entry, the holiday is over.
    expect(predictCalendar(xRow({ ...restore, schedule: { dates: [], weekly: [] }, next_change_at: new Date('2026-12-27T00:00:00Z') }))).toBe('main')
  })
  it('reads the holiday data it is given', () => {
    const occurrences = vi.fn(() => (id: string, year: number) => (id === 'fake' && year === 2026 ? [{ start: '2026-12-05', days: 1 }] : []))
    const holidays = { country: 'GB', region: 'ENG', picks: [pick({ id: 'fake' })] }
    expect(predictCalendar(calRow({ holidays, rkeys: ['main', 'sat', 'xmas'] }), { occurrences })).toBe('xmas')
    expect(occurrences).toHaveBeenCalledWith('GB', 'ENG')
  })
})

describe('runNextLookWarm', () => {
  const flip = new Date('2026-12-05T00:00:00Z')

  it('queries only the window ahead, with a bounded batch', async () => {
    const { pool, query } = fakePool({})
    await runNextLookWarm(pool, { warm: vi.fn() }, NOW)
    const until = new Date(NOW.getTime() + cfg.windowMs)
    expect(query).toHaveBeenCalledWith(CALENDAR_SQL, [NOW, until, cfg.batch, String(NOW.getTime() / 1000), ''])
    expect(query).toHaveBeenCalledWith(AWAY_END_SQL, [NOW, until, cfg.batch, String(NOW.getTime() / 1000), ''])
  })

  it('pages through the whole window, so accounts after the first page are warmed too', async () => {
    const small = { ...cfg, batch: 2 }
    const dids = ['did:plc:a', 'did:plc:b', 'did:plc:c', 'did:plc:d', 'did:plc:e']
    const all = dids.map((did) => ({ did, away_end_at: flip, away_prev_default_rkey: 'p', cursor_t: String(flip.getTime() / 1000) }))
    const query = vi.fn(async (sql: string, params: unknown[]) => {
      if (sql === CALENDAR_SQL) return { rows: [] }
      if (sql === AWAY_END_SQL) {
        const [, , limit, t, did] = params as [Date, Date, number, string, string]
        const ms = Number(t) * 1000
        return { rows: all.filter((r) => r.away_end_at.getTime() > ms || (r.away_end_at.getTime() === ms && r.did > did)).slice(0, limit) }
      }
      return { rows: [{ cid: `cid-${params[0]}` }] }
    })
    const warm = vi.fn(async () => {})
    const r = await runNextLookWarm({ query } as unknown as pg.Pool, { warm, cfg: small }, new Date(flip.getTime() - MIN))
    expect(r).toMatchObject({ upcoming: 5, warmed: 5 })
    expect(query.mock.calls.filter((c) => c[0] === AWAY_END_SQL)).toHaveLength(3)
    expect(query).toHaveBeenCalledWith(AWAY_END_SQL, [expect.any(Date), expect.any(Date), 2, String(flip.getTime() / 1000), 'did:plc:b'])
  })

  it('warms calendar and away-end flips once their warm time comes, and only once', async () => {
    const now = new Date(Math.max(dueAt('did:plc:cal', flip).getTime(), dueAt('did:plc:away', flip).getTime()))
    const { pool } = fakePool({
      calendar: [calRow()],
      away: [{ did: 'did:plc:away', away_end_at: flip, away_prev_default_rkey: 'prev' }],
      cids: { 'did:plc:cal|sat': 'bafysat', 'did:plc:away|prev': 'bafyprev' },
    })
    const warm = vi.fn(async () => {})
    const done = new Map<string, number>()
    expect(await runNextLookWarm(pool, { warm, done }, now)).toEqual({ upcoming: 2, due: 2, warmed: 2, skipped: 0, failed: 0 })
    expect(warm.mock.calls.sort()).toEqual([['did:plc:away', 'bafyprev'], ['did:plc:cal', 'bafysat']])
    const again = await runNextLookWarm(pool, { warm, done }, new Date(now.getTime() + MIN))
    expect(again).toMatchObject({ due: 2, warmed: 0, skipped: 2 })
    expect(warm).toHaveBeenCalledTimes(2)
  })

  it('waits until the per-DID warm time', async () => {
    const { pool } = fakePool({ calendar: [calRow()], cids: { 'did:plc:cal|sat': 'bafysat' } })
    const warm = vi.fn(async () => {})
    const early = new Date(dueAt('did:plc:cal', flip).getTime() - 1)
    expect(await runNextLookWarm(pool, { warm }, early)).toMatchObject({ upcoming: 1, due: 0, warmed: 0 })
    expect(warm).not.toHaveBeenCalled()
  })

  it('skips an image that is blocked or gone (no CID row)', async () => {
    const { pool } = fakePool({ calendar: [calRow()] })
    const warm = vi.fn(async () => {})
    expect(await runNextLookWarm(pool, { warm }, dueAt('did:plc:cal', flip))).toMatchObject({ due: 1, warmed: 0, skipped: 1 })
    expect(warm).not.toHaveBeenCalled()
  })

  it('logs and counts a failure for one account, keeps going, and never throws', async () => {
    const now = new Date(flip.getTime() - MIN)
    const { pool } = fakePool({
      away: [
        { did: 'did:plc:a', away_end_at: flip, away_prev_default_rkey: 'p' },
        { did: 'did:plc:b', away_end_at: flip, away_prev_default_rkey: 'p' },
      ],
      cids: { 'did:plc:a|p': 'bafya', 'did:plc:b|p': 'bafyb' },
    })
    const warm = vi.fn(async (did: string) => { if (did === 'did:plc:a') throw new Error('boom') })
    expect(await runNextLookWarm(pool, { warm }, now)).toEqual({ upcoming: 2, due: 2, warmed: 1, skipped: 0, failed: 1 })
  })

  it('requests the signed /img URLs at WARM_SIZES, within the warmer concurrency cap', async () => {
    const now = new Date(flip.getTime() - MIN)
    const dids = ['did:plc:a', 'did:plc:b', 'did:plc:c']
    const { pool } = fakePool({
      away: dids.map((did) => ({ did, away_end_at: flip, away_prev_default_rkey: 'p' })),
      cids: Object.fromEntries(dids.map((d) => [`${d}|p`, `bafy-${d.slice(-1)}`])),
    })
    let active = 0
    let peak = 0
    const urls: string[] = []
    const fetch = vi.fn(async (url: string) => {
      active++
      peak = Math.max(peak, active)
      urls.push(url)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return new Response('x', { status: 200 })
    })
    const warmer = new CacheWarmer({ publicUrl: 'https://cdn.test/', signingSecret: 'sig', fetch: fetch as unknown as typeof globalThis.fetch, config: { sizes: WARM_SIZES, formats: ['png'], concurrency: 2, maxPerMinute: 1000 }, log: () => {} })
    const r = await runNextLookWarm(pool, { warm: (d, c) => warmer.warm(d, c) }, now)
    expect(r.warmed).toBe(3)
    expect(peak).toBeLessThanOrEqual(2)
    const expected = dids.flatMap((d) => WARM_SIZES.map((s) => 'https://cdn.test' + imagePath('sig', d, `bafy-${d.slice(-1)}`, s, 'png')))
    expect(urls.sort()).toEqual(expected.sort())
  })
})

describe('warmNextLookJob', () => {
  const pool = {} as pg.Pool
  const warm = vi.fn(async () => {})
  it('is off with the kill switch', () => {
    expect(warmNextLookJob(pool, { WARM_NEXT_LOOK: 'off' }, warm)).toBeNull()
    expect(warmNextLookJob(pool, { WARM_NEXT_LOOK: ' OFF ' }, warm)).toBeNull()
  })
  it('is off when cache warming is off', () => {
    expect(warmNextLookJob(pool, {}, undefined)).toBeNull()
  })
  it('runs every minute by default when warming is on', () => {
    expect(warmNextLookJob(pool, {}, warm)).toMatchObject({ name: 'warm_next_look', everyMs: 60_000 })
  })
})

const url = process.env.TEST_DATABASE_URL
const schema = `t_warmnext_${process.pid}_${Date.now()}`
describe.skipIf(!url)('next look warm queries (database)', () => {
  let pool: pg.Pool
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: url })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    await admin.end()
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
    const dir = new URL('../../../db/migrations/', import.meta.url)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await pool.query(readFileSync(new URL(f, dir), 'utf8'))
  })
  afterAll(async () => {
    await pool?.query(`DROP SCHEMA ${schema} CASCADE`)
    await pool?.end()
  })

  it('finds flips in the window and leaves out hidden, inactive, pushed, labeled and blocked accounts', async () => {
    const flip = new Date('2026-12-05T00:00:00Z') // a Saturday in UTC
    const now = new Date(flip.getTime() - MIN)
    const img = (did: string, rkey: string, cid: string, isDefault: boolean) =>
      pool.query(`INSERT INTO images (did, rkey, cid, mime_type, rating, is_default, created_at) VALUES ($1, $2, $3, 'image/png', 'g', $4, now())`, [did, rkey, cid, isDefault])
    const cal = async (did: string, at: Date) => {
      await img(did, 'main', `${did}-main`, true)
      await img(did, 'sat', `${did}-sat`, false)
      await pool.query(`INSERT INTO avatar_schedule (did, schedule, timezone, next_change_at) VALUES ($1, $2, 'UTC', $3)`,
        [did, JSON.stringify({ dates: [], weekly: [{ weekday: 6, image: 'sat' }] }), at])
    }
    const away = async (did: string) => {
      await img(did, 'main', `${did}-main`, false)
      await img(did, 'away', `${did}-away`, true)
      await pool.query(`INSERT INTO avatar_effects (did, away_state, away_start_at, away_end_at, away_image_rkey, away_prev_default_rkey)
                        VALUES ($1, 'active', $2, $3, 'away', 'main')`, [did, new Date(flip.getTime() - 86_400_000), flip])
    }
    await cal('did:plc:cal', flip)
    await cal('did:plc:later', new Date(flip.getTime() + 20 * MIN))
    await cal('did:plc:hidden', flip)
    await pool.query(`INSERT INTO visibility_rules (did, hidden_profile) VALUES ('did:plc:hidden', true)`)
    await cal('did:plc:inactive', flip)
    await pool.query(`INSERT INTO repos (did, active, status) VALUES ('did:plc:inactive', false, 'takendown')`)
    await away('did:plc:away')
    await away('did:plc:pushed')
    await pool.query(`INSERT INTO bsky_avatar_sync (did, app, enabled) VALUES ('did:plc:pushed', 'bluesky', true)`)
    await away('did:plc:labeled')
    await pool.query(`INSERT INTO moderation_labels (src, subject, subject_did, val, cts) VALUES ('did:plc:labeler', 'did:plc:labeled', 'did:plc:labeled', '!hide', now())`)
    await away('did:plc:blocked')
    await pool.query(`INSERT INTO blocked_images (did, cid) VALUES ('did:plc:blocked', 'did:plc:blocked-main')`)

    const warm = vi.fn(async () => {})
    const r = await runNextLookWarm(pool, { warm }, now)
    expect(r).toEqual({ upcoming: 3, due: 3, warmed: 2, skipped: 1, failed: 0 })
    expect(warm.mock.calls.sort()).toEqual([['did:plc:away', 'did:plc:away-main'], ['did:plc:cal', 'did:plc:cal-sat']])
  })
})
