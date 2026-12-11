import { createHash } from 'node:crypto'
import type pg from 'pg'
import { predictCalendar, type CalendarRow } from '@blueyvatar/core/schedule-predict'
import { log } from './obs.js'
import { posInt } from './env.js'
import { job as defineJob, type JobDef } from './jobs/schedule.js'

/**
 * Warms the next scheduled avatar before it flips (part of issue #218, "Flip burst").
 *
 * A scheduled change (avatar calendar entry, out-of-office ending) makes another image record the default. Its blob
 * may have left the CDN since it was uploaded, so the first viewers per size would pay a resize. This job finds flips
 * due within the next window, works out which existing image will be the default, and warms its signed `/img` URLs
 * (WARM_SIZES x WARM_FORMATS) through the same CacheWarmer that warms uploads, a few minutes before the flip.
 *
 * Only flips onto an image that already exists can be warmed. Skipped, because the image is rendered at flip time:
 * out-of-office switch-on, and a calendar flip while a frame or filter look is in force. Also skipped: accounts whose
 * new default is pushed to another app (the push purges and re-warms anyway), and hidden, inactive, labeled or blocked
 * accounts and images. Holiday picks are resolved with the same data as the web app (@blueyvatar/core/holiday-data).
 *
 * Each account warms at `flip - lead + jitter`, where jitter is 0 to 300 seconds from a hash of the DID, so accounts
 * that flip at the same local midnight do not all warm in the same second. A warm is done once per (DID, flip, CID).
 * Best-effort: it uses the indexer's one CacheWarmer, which never throws, shares WARM_CONCURRENCY and
 * WARM_MAX_PER_MINUTE with upload warming (work over the cap is dropped), times out, and does not retry.
 *
 * Env: WARM_NEXT_LOOK (`off` turns it off), WARM_NEXT_LOOK_WINDOW_SECONDS (default 600),
 * WARM_NEXT_LOOK_LEAD_SECONDS (default 420, at least 360), WARM_NEXT_LOOK_BATCH (default 50 rows per page, at most
 * MAX_PAGES pages per kind of flip per run).
 * Also off when warming is off (PUBLIC_DELIVERY_URL or IMG_SIGNING_SECRET unset).
 */

type Env = Record<string, string | undefined>
type Warm = (did: string, cid: string) => Promise<void>

/** Largest per-DID jitter in seconds. */
export const JITTER_MAX_SECONDS = 300
/** Lead must cover the jitter plus one job interval, so a warm always lands before the flip. */
const MIN_LEAD_SECONDS = JITTER_MAX_SECONDS + 60
const EVERY_MS = 60_000

export interface NextLookConfig {
  windowMs: number
  leadMs: number
  /** Rows per page. Each run pages through the whole window, up to MAX_PAGES pages per kind of flip. */
  batch: number
}

/** Page cap per kind of flip per run, so one huge midnight cannot make a run unbounded. */
export const MAX_PAGES = 20
/** Concurrent flip lookups. Matches the default pg pool size (PG_POOL_MAX), so lookups do not queue on the pool. */
const LOOKUP_CONCURRENCY = 5

export const DEFAULT_NEXT_LOOK_CONFIG: NextLookConfig = { windowMs: 600_000, leadMs: 420_000, batch: 50 }

/** Reads the config. Invalid values fall back to the default; lead is held between MIN_LEAD_SECONDS and the window. */
export function nextLookConfigFromEnv(env: Env = process.env): NextLookConfig {
  const d = DEFAULT_NEXT_LOOK_CONFIG
  const leadS = Math.max(MIN_LEAD_SECONDS, posInt(env.WARM_NEXT_LOOK_LEAD_SECONDS, d.leadMs / 1000))
  const windowS = Math.max(leadS, posInt(env.WARM_NEXT_LOOK_WINDOW_SECONDS, d.windowMs / 1000))
  return {
    windowMs: windowS * 1000,
    leadMs: leadS * 1000,
    batch: posInt(env.WARM_NEXT_LOOK_BATCH, d.batch),
  }
}

/** Deterministic per-DID jitter, 0 to JITTER_MAX_SECONDS inclusive, in milliseconds. */
export function jitterMs(did: string): number {
  return (createHash('sha256').update(did).digest().readUInt32BE(0) % (JITTER_MAX_SECONDS + 1)) * 1000
}

/** When to warm for a flip at `flipAt`. */
export const warmAt = (did: string, flipAt: Date, cfg: NextLookConfig): number => flipAt.getTime() - cfg.leadMs + jitterMs(did)

/** One upcoming flip whose new default is known. */
export interface Flip {
  did: string
  flipAt: Date
  rkey: string
  source: 'calendar' | 'away-end'
}

/** Account-level gates: inactive repo, hidden profile, a push app turned on, any active moderation label. */
const GATES = (t: string) => `
  NOT EXISTS (SELECT 1 FROM repos r WHERE r.did = ${t}.did AND NOT r.active)
  AND NOT EXISTS (SELECT 1 FROM visibility_rules v WHERE v.did = ${t}.did AND v.hidden_profile)
  AND NOT EXISTS (SELECT 1 FROM bsky_avatar_sync p WHERE p.did = ${t}.did AND p.enabled)
  AND NOT EXISTS (SELECT 1 FROM moderation_labels l WHERE l.subject_did = ${t}.did AND (l.exp IS NULL OR l.exp > now()))`

export const CALENDAR_SQL = `
  SELECT s.did, s.schedule, s.holidays, s.timezone, s.next_change_at, s.applied_image, s.applied_default,
         EXTRACT(EPOCH FROM s.next_change_at) AS cursor_t,
         s.prev_default, s.prev_look_source, e.frame_image_rkey, e.away_image_rkey, e.away_state, e.away_end_at,
         (SELECT i.rkey FROM images i WHERE i.did = s.did AND i.is_default ORDER BY i.indexed_at DESC LIMIT 1) AS default_rkey,
         (SELECT array_agg(i.rkey) FROM images i WHERE i.did = s.did) AS rkeys
    FROM avatar_schedule s LEFT JOIN avatar_effects e ON e.did = s.did
  WHERE s.next_change_at > $1 AND s.next_change_at <= $2 AND (EXTRACT(EPOCH FROM s.next_change_at), s.did) > ($4::numeric, $5) AND ${GATES('s')}
   ORDER BY s.next_change_at, s.did LIMIT $3`

export const AWAY_END_SQL = `
  SELECT e.did, e.away_end_at, e.away_prev_default_rkey, EXTRACT(EPOCH FROM e.away_end_at) AS cursor_t
    FROM avatar_effects e
   WHERE e.away_state = 'active' AND e.away_end_at > $1 AND e.away_end_at <= $2 AND (EXTRACT(EPOCH FROM e.away_end_at), e.did) > ($4::numeric, $5)
     AND e.away_prev_default_rkey IS NOT NULL
     AND EXISTS (SELECT 1 FROM images i WHERE i.did = e.did AND i.rkey = e.away_image_rkey AND i.is_default)
     AND ${GATES('e')}
   ORDER BY e.away_end_at, e.did LIMIT $3`

/** Resolves (did, rkey) to the blob CID, leaving out blocked images. */
export const CID_SQL = `
  SELECT i.cid FROM images i
   WHERE i.did = $1 AND i.rkey = $2
     AND NOT EXISTS (SELECT 1 FROM blocked_images b WHERE b.did = i.did AND b.cid = i.cid AND b.unblocked_at IS NULL)`

type CalRow = CalendarRow & { cursor_t: string }

/**
 * Reads every row of one query in the window, a page at a time, keyed on (time, did). Rows stay in the window until
 * their flip, so without paging the same first page would come back on every run and later accounts never warm.
 * The cursor is the time as epoch seconds from SQL (numeric). A JS Date would drop the microseconds, so a page
 * boundary row could repeat.
 */
async function pages<R extends { did: string; cursor_t: string }>(pool: pg.Pool, sql: string, now: Date, until: Date, cfg: NextLookConfig): Promise<R[]> {
  const out: R[] = []
  let cursor: [string, string] = [String(now.getTime() / 1000), '']
  for (let page = 0; page < MAX_PAGES; page++) {
    const { rows } = await pool.query<R>(sql, [now, until, cfg.batch, cursor[0], cursor[1]])
    out.push(...rows)
    if (rows.length < cfg.batch) break
    const last = rows[rows.length - 1]!
    cursor = [last.cursor_t, last.did]
  }
  return out
}

/** Every upcoming flip in (now, now + window] whose new default is an existing image. */
export async function findFlips(pool: pg.Pool, now: Date, cfg: NextLookConfig): Promise<Flip[]> {
  const until = new Date(now.getTime() + cfg.windowMs)
  type AwayRow = { did: string; away_end_at: Date; away_prev_default_rkey: string; cursor_t: string }
  const [cal, away] = await Promise.all([
    pages<CalRow>(pool, CALENDAR_SQL, now, until, cfg),
    pages<AwayRow>(pool, AWAY_END_SQL, now, until, cfg),
  ])
  const flips: Flip[] = []
  for (const row of cal) {
    const rkey = predictCalendar(row)
    if (rkey) flips.push({ did: row.did, flipAt: row.next_change_at, rkey, source: 'calendar' })
  }
  for (const row of away) flips.push({ did: row.did, flipAt: row.away_end_at, rkey: row.away_prev_default_rkey, source: 'away-end' })
  return flips
}

export type NextLookRun = { upcoming: number; due: number; warmed: number; skipped: number; failed: number }

export interface RunDeps {
  warm: Warm
  cfg?: NextLookConfig
  /** Warms already done, keyed by did, flip time and CID, with when the key may be forgotten. Kept between runs. */
  done?: Map<string, number>
}

/** One pass: warm each flip whose warm time has come and which was not warmed yet. Never throws for one account. */
export async function runNextLookWarm(pool: pg.Pool, deps: RunDeps, now: Date = new Date()): Promise<NextLookRun> {
  const cfg = deps.cfg ?? DEFAULT_NEXT_LOOK_CONFIG
  const done = deps.done ?? new Map<string, number>()
  for (const [k, until] of done) if (until <= now.getTime()) done.delete(k)
  const out: NextLookRun = { upcoming: 0, due: 0, warmed: 0, skipped: 0, failed: 0 }
  const flips = await findFlips(pool, now, cfg)
  out.upcoming = flips.length
  const one = async (f: Flip): Promise<void> => {
    if (warmAt(f.did, f.flipAt, cfg) > now.getTime()) return
    out.due++
    try {
      const { rows } = await pool.query<{ cid: string }>(CID_SQL, [f.did, f.rkey])
      const cid = rows[0]?.cid
      if (!cid) { out.skipped++; return }
      const key = `${f.did}|${f.flipAt.getTime()}|${cid}`
      if (done.has(key)) { out.skipped++; return }
      done.set(key, f.flipAt.getTime() + cfg.windowMs)
      await deps.warm(f.did, cid)
      out.warmed++
    } catch (err) {
      out.failed++
      log.warn('next look warm failed', { did: f.did, source: f.source, error: (err as Error).message })
    }
  }
  let next = 0
  const lane = async (): Promise<void> => {
    while (next < flips.length) await one(flips[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, flips.length) }, lane))
  return out
}

/**
 * Job factory for the `jobs` list in index.ts. `warm` is the indexer's shared warm hook (warmerFromEnv), so the
 * concurrency and per-minute caps cover upload warming and this job together. Null (off) when WARM_NEXT_LOOK=off or
 * warming is not configured.
 */
export function warmNextLookJob(pool: pg.Pool, env: Env = process.env, warm?: Warm): JobDef | null {
  if ((env.WARM_NEXT_LOOK ?? '').trim().toLowerCase() === 'off') {
    log.info('WARM_NEXT_LOOK is off; the next scheduled avatar is not warmed')
    return null
  }
  if (!warm) {
    log.info('cache warming is off, so the next scheduled avatar is not warmed')
    return null
  }
  const cfg = nextLookConfigFromEnv(env)
  const done = new Map<string, number>()
  return defineJob({
    name: 'warm_next_look',
    label: 'next look warm',
    everyMs: EVERY_MS,
    run: () => runNextLookWarm(pool, { warm, cfg, done }),
    summarize: (r) => (r.due || r.failed) && r,
  })
}
