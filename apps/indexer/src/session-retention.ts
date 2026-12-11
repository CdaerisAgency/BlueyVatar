import type pg from 'pg'
import { persistedJob } from './jobs/persisted-job.js'
import type { JobFactory } from './jobs/schedule.js'

/**
 * oauth_session has no expiry column, and the web app sets updated_at on every token write. A row untouched for 90 days
 * holds a token set its user has not used in that window. This rule is derived, not an owner decision.
 */
const OAUTH_IDLE_DAYS = 90

type PurgeResult = { adminSessions: number; oauthSessions: number }

/** Deletes admin sessions past expires_at and oauth_session rows idle for OAUTH_IDLE_DAYS. */
export async function purgeExpiredSessions(pool: Pick<pg.Pool, 'query'>, now: Date = new Date()): Promise<PurgeResult> {
  const admin = await pool.query('DELETE FROM admin_sessions WHERE expires_at < $1', [now])
  const oauth = await pool.query(`DELETE FROM oauth_session WHERE updated_at < $1::timestamptz - make_interval(days => ${OAUTH_IDLE_DAYS})`, [now])
  return { adminSessions: admin.rowCount ?? 0, oauthSessions: oauth.rowCount ?? 0 }
}

/** Deletes expired admin sessions and idle oauth_session rows. Runs once a day. */
export const sessionPurgeJob: JobFactory = (pool) => persistedJob(pool, {
  name: 'session_purge', intervalMs: 24 * 60 * 60 * 1000, run: () => purgeExpiredSessions(pool),
  summarize: (r) => (r.adminSessions || r.oauthSessions) && r,
})
