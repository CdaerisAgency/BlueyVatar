import type pg from 'pg'
import { persistedJob } from './jobs/persisted-job.js'
import type { JobFactory } from './jobs/schedule.js'

/** Deletes rate window rows whose window has ended. Returns the number removed. */
export async function cleanupRateWindows(pool: pg.Pool): Promise<number> {
  const res = await pool.query('DELETE FROM rate_windows WHERE reset_at <= now()')
  return res.rowCount ?? 0
}

/** Reclaims space from expired rate windows once a day. Expired rows are reset on next use, so this only reclaims space. */
export const rateCleanupJob: JobFactory = (pool) => persistedJob(pool, {
  name: 'rate_window_cleanup',
  intervalMs: 24 * 60 * 60 * 1000,
  run: () => cleanupRateWindows(pool),
})
