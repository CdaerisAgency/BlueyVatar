import { readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { persistedJob } from './persisted-job.js'

// Runs against a real Postgres when TEST_DATABASE_URL is set; each run uses a throwaway schema.
const url = process.env.TEST_DATABASE_URL
const migration = readFileSync(new URL('../../../../db/migrations/0048_job_runs.sql', import.meta.url), 'utf8')
const schema = `t_jobruns_${process.pid}_${Date.now()}`
const HOUR = 60 * 60 * 1000
const START = new Date('2030-01-01T00:00:00Z')

describe.skipIf(!url)('persisted jobs', () => {
  let pool: pg.Pool
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: url })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    await admin.end()
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
    await pool.query(migration)
  }, 60_000)
  beforeEach(async () => {
    await pool.query('TRUNCATE job_runs')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(START)
  })
  afterEach(() => vi.useRealTimers())
  afterAll(async () => {
    await pool?.query(`DROP SCHEMA ${schema} CASCADE`)
    await pool?.end()
  }, 60_000)

  it('runs when it has never run, and records the start time', async () => {
    const run = vi.fn(async () => 'done')
    await persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()
    expect(run).toHaveBeenCalledOnce()
    const { rows } = await pool.query('SELECT ran_at FROM job_runs WHERE job = $1', ['demo'])
    expect(rows[0].ran_at).toEqual(START)
  })

  it('skips a run inside the interval, including one started by a fresh job after a restart', async () => {
    const run = vi.fn(async () => 'done')
    await persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()
    vi.setSystemTime(new Date(START.getTime() + 23 * HOUR))
    await persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()
    expect(run).toHaveBeenCalledOnce()
  })

  it('runs again once the interval has passed', async () => {
    const run = vi.fn(async () => 'done')
    await persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()
    vi.setSystemTime(new Date(START.getTime() + 24 * HOUR))
    await persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('does not record a failed run, so the next check runs it again', async () => {
    const run = vi.fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce('done')
    await expect(persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()).rejects.toThrow('db down')
    expect((await pool.query('SELECT 1 FROM job_runs WHERE job = $1', ['demo'])).rowCount).toBe(0)
    await persistedJob(pool, { name: 'demo', intervalMs: 24 * HOUR, run }).run()
    expect(run).toHaveBeenCalledTimes(2)
  })
})
