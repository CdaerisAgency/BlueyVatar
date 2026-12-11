import type pg from 'pg'
import { job, type JobDef } from './schedule.js'

/** How often a persisted job checks whether it is due, so a run starts at most this long after it is due. */
const CHECK_EVERY_MS = 60 * 60 * 1000

export type PersistedJob<R> = {
  /** `job_runs` key and error-tracker tag. */
  name: string
  /** Minimum time between two runs. */
  intervalMs: number
  run: () => Promise<R>
  summarize?: (result: R) => Record<string, unknown> | undefined | null | false | 0 | ''
}

/**
 * A job that runs at most once per `intervalMs`. The start time of the last run that succeeded is kept in `job_runs`, so a
 * restart does not reset the schedule. A failed run is not recorded, so the next hourly check tries again.
 */
export function persistedJob<R>(pool: pg.Pool, def: PersistedJob<R>): JobDef {
  return job<R | null>({
    name: def.name,
    everyMs: CHECK_EVERY_MS,
    run: async () => {
      const { rows } = await pool.query<{ ran_at: Date }>('SELECT ran_at FROM job_runs WHERE job = $1', [def.name])
      const startedAt = new Date()
      if (rows[0] && startedAt.getTime() - rows[0].ran_at.getTime() < def.intervalMs) return null
      const result = await def.run()
      await pool.query(
        'INSERT INTO job_runs (job, ran_at) VALUES ($1, $2) ON CONFLICT (job) DO UPDATE SET ran_at = excluded.ran_at',
        [def.name, startedAt],
      )
      return result
    },
    summarize: (r) => r !== null && def.summarize?.(r),
  })
}
