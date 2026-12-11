import { readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { purgeExpiredSessions } from './session-retention.js'

const url = process.env.TEST_DATABASE_URL
const schema = `t_sessions_${process.pid}_${Date.now()}`
const mig = (n: string) => readFileSync(new URL(`../../../db/migrations/${n}.sql`, import.meta.url), 'utf8')
// 90 days before 2026-06-01 is 2026-03-03.
const NOW = new Date('2026-06-01T00:00:00Z')

describe.skipIf(!url)('session purge', () => {
  let pool: pg.Pool
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: url })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    await admin.end()
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
    for (const n of ['0001_init', '0002_web_auth', '0007_encrypt_oauth', '0021_admin']) await pool.query(mig(n))
    const addAdmin = (tokenHash: string, expires: string) =>
      pool.query("INSERT INTO admin_sessions (token_hash, did, created_at, expires_at) VALUES ($1, 'did:plc:a', '2026-05-01T00:00:00Z', $2)", [tokenHash, expires])
    await addAdmin('a'.repeat(64), '2026-05-31T23:59:59Z')
    await addAdmin('b'.repeat(64), '2026-06-01T00:00:01Z')
    await pool.query("INSERT INTO oauth_session (sub, value, updated_at) VALUES ('did:plc:idle', 'v', '2026-03-02T23:59:59Z'), ('did:plc:recent', 'v', '2026-03-03T00:00:00Z')")
  })
  afterAll(async () => {
    await pool?.query(`DROP SCHEMA ${schema} CASCADE`)
    await pool?.end()
  })

  it('deletes expired admin sessions and oauth sessions idle 90 days and keeps the rest', async () => {
    expect(await purgeExpiredSessions(pool, NOW)).toEqual({ adminSessions: 1, oauthSessions: 1 })
    expect((await pool.query('SELECT sub FROM oauth_session')).rows).toEqual([{ sub: 'did:plc:recent' }])
    expect((await pool.query('SELECT token_hash FROM admin_sessions')).rows).toEqual([{ token_hash: 'b'.repeat(64) }])
  })

  it('is idempotent', async () => {
    expect(await purgeExpiredSessions(pool, NOW)).toEqual({ adminSessions: 0, oauthSessions: 0 })
  })
})
