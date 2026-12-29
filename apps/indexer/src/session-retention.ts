import type pg from 'pg'
import { persistedJob } from './jobs/persisted-job.js'
import type { JobFactory } from './jobs/schedule.js'

/**
 * oauth_session has no expiry column, and the web app sets updated_at on every token write. A row untouched for 90 days
 * holds a token set its user has not used in that window. This rule is derived, not an owner decision.
 */
const OAUTH_IDLE_DAYS = 90

type PurgeResult = { adminSessions: number; oauthSessions: number; adminInvites: number; adminResets: number; adminPendingSignins: number }

/**
 * Deletes expired admin sessions, oauth_session rows idle for OAUTH_IDLE_DAYS, and admin account links and sign-ins
 * that can no longer be used. An invite row holds a password hash and a candidate TOTP secret until it is used or
 * revoked, so deleting a finished or expired invite also drops those secrets.
 */
export async function purgeExpiredSessions(pool: Pick<pg.Pool, 'query'>, now: Date = new Date()): Promise<PurgeResult> {
  const admin = await pool.query('DELETE FROM admin_sessions WHERE expires_at < $1', [now])
  const idleBefore = new Date(now.getTime() - OAUTH_IDLE_DAYS * 24 * 60 * 60 * 1000)
  const oauth = await pool.query('DELETE FROM oauth_session WHERE updated_at < $1', [idleBefore])
  const invites = await pool.query('DELETE FROM admin_invites WHERE expires_at < $1 OR used_at IS NOT NULL OR revoked_at IS NOT NULL', [now])
  const resets = await pool.query('DELETE FROM admin_password_resets WHERE expires_at < $1 OR used_at IS NOT NULL', [now])
  const pending = await pool.query('DELETE FROM admin_pending_signins WHERE expires_at < $1', [now])
  return {
    adminSessions: admin.rowCount ?? 0,
    oauthSessions: oauth.rowCount ?? 0,
    adminInvites: invites.rowCount ?? 0,
    adminResets: resets.rowCount ?? 0,
    adminPendingSignins: pending.rowCount ?? 0,
  }
}

/** Deletes expired or finished admin rows and idle oauth_session rows. Runs once a day. */
export const sessionPurgeJob: JobFactory = (pool) => persistedJob(pool, {
  name: 'session_purge', intervalMs: 24 * 60 * 60 * 1000, run: () => purgeExpiredSessions(pool),
  summarize: (r) => (r.adminSessions || r.oauthSessions || r.adminInvites || r.adminResets || r.adminPendingSignins) && r,
})
