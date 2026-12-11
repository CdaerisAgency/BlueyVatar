import type pg from 'pg'
import { errors, log } from '../obs.js'

/** What one scheduled job needs. `name` is the error-tracker tag and, with underscores as spaces, the log text unless `label` is given. */
export type JobDef = {
  name: string
  everyMs: number
  run: () => Promise<unknown>
  /** Log text for this job when it differs from `name` with spaces. */
  label?: string
  /** Run once right away, then on the interval. Default true. */
  startNow?: boolean
}

/** Builds a job from the pool, or returns null when its settings turn it off. One of these per job module goes in the `jobs` list in index.ts. */
export type JobFactory = (pool: pg.Pool) => JobDef | null

function logText(def: Pick<JobDef, 'name' | 'label'>): string {
  return def.label ?? def.name.replace(/_/g, ' ')
}

/**
 * Builds a job whose run logs its own summary. `summarize` turns the result into log fields; return nothing to stay quiet
 * (most runs find nothing to do).
 */
export function job<R>(def: Omit<JobDef, 'run'> & {
  run: () => Promise<R>
  summarize?: (result: R) => Record<string, unknown> | undefined | null | false | 0 | ''
}): JobDef {
  const { run, summarize, ...rest } = def
  const label = logText(rest)
  return { ...rest, run: async () => { const fields = summarize?.(await run()); if (fields) log.info(label, fields) } }
}

/** Runs a job now and then on an interval, never overlapping itself. Failures are logged and retried on the next tick. */
export function scheduleJob(job: JobDef): NodeJS.Timeout {
  const label = logText(job)
  let running = false
  const tick = () => {
    if (running) return
    running = true
    job.run()
      .catch((err) => {
        log.error(`${label} failed`, { err })
        errors.captureException(err, { tags: { task: job.name } })
      })
      .finally(() => { running = false })
  }
  if (job.startNow !== false) tick()
  const timer = setInterval(tick, job.everyMs)
  timer.unref()
  return timer
}

/** Starts every job in order, skipping the ones that turned themselves off. */
export function startJobs(pool: pg.Pool, jobs: JobFactory[]): void {
  for (const make of jobs) {
    const job = make(pool)
    if (job) scheduleJob(job)
  }
}
