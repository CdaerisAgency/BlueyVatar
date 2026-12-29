import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { purgeExpiredSessions } from './session-retention.js'

const url = process.env.TEST_DATABASE_URL
const schema = `t_sessions_${process.pid}_${Date.now()}`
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
    const dir = new URL('../../../db/migrations/', import.meta.url)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await pool.query(readFileSync(new URL(f, dir), 'utf8'))
    const { rows } = await pool.query("INSERT INTO admin_accounts (email, role, created_by) VALUES ('owner@example.test', 'owner', 'cli') RETURNING id::int AS id")
    const adminId = rows[0]!.id
    const addSession = (tokenHash: string, expires: string) =>
      pool.query('INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at) VALUES ($1, $2, $3, $4)', [tokenHash, adminId, '2026-05-01T00:00:00Z', expires])
    await addSession('a'.repeat(64), '2026-05-31T23:59:59Z')
    await addSession('b'.repeat(64), '2026-06-01T00:00:01Z')
    await pool.query("INSERT INTO oauth_session (sub, value, updated_at) VALUES ('did:plc:idle', 'v', '2026-03-02T23:59:59Z'), ('did:plc:recent', 'v', '2026-03-03T00:00:00Z')")
    const addInvite = (email: string, tokenHash: string, expires: string, usedAt: string | null) =>
      pool.query(
        "INSERT INTO admin_invites (token_hash, email, role, invited_by, expires_at, password_hash, used_at) VALUES ($1, $2, 'admin', 'cli', $3, 'hash', $4)",
        [tokenHash, email, expires, usedAt],
      )
    await addInvite('old@example.test', 'c'.repeat(64), '2026-05-31T00:00:00Z', null)
    await addInvite('used@example.test', 'd'.repeat(64), '2026-06-02T00:00:00Z', '2026-05-30T00:00:00Z')
    await addInvite('live@example.test', 'e'.repeat(64), '2026-06-02T00:00:00Z', null)
    const addReset = (tokenHash: string, expires: string) =>
      pool.query('INSERT INTO admin_password_resets (token_hash, admin_id, expires_at) VALUES ($1, $2, $3)', [tokenHash, adminId, expires])
    await addReset('f'.repeat(64), '2026-05-31T00:00:00Z')
    await addReset('0'.repeat(64), '2026-06-01T00:30:00Z')
    const addPending = (tokenHash: string, expires: string) =>
      pool.query('INSERT INTO admin_pending_signins (token_hash, admin_id, expires_at) VALUES ($1, $2, $3)', [tokenHash, adminId, expires])
    await addPending('1'.repeat(64), '2026-05-31T23:59:00Z')
    await addPending('2'.repeat(64), '2026-06-01T00:05:00Z')
  })
  afterAll(async () => {
    await pool?.query(`DROP SCHEMA ${schema} CASCADE`)
    await pool?.end()
  })

  it('deletes expired or finished admin and oauth rows and keeps the rest', async () => {
    expect(await purgeExpiredSessions(pool, NOW)).toEqual({ adminSessions: 1, oauthSessions: 1, adminInvites: 2, adminResets: 1, adminPendingSignins: 1 })
    expect((await pool.query('SELECT sub FROM oauth_session')).rows).toEqual([{ sub: 'did:plc:recent' }])
    expect((await pool.query('SELECT token_hash FROM admin_sessions')).rows).toEqual([{ token_hash: 'b'.repeat(64) }])
    expect((await pool.query('SELECT email FROM admin_invites')).rows).toEqual([{ email: 'live@example.test' }])
    expect((await pool.query('SELECT token_hash FROM admin_password_resets')).rows).toEqual([{ token_hash: '0'.repeat(64) }])
    expect((await pool.query('SELECT token_hash FROM admin_pending_signins')).rows).toEqual([{ token_hash: '2'.repeat(64) }])
  })

  it('is idempotent', async () => {
    expect(await purgeExpiredSessions(pool, NOW)).toEqual({ adminSessions: 0, oauthSessions: 0, adminInvites: 0, adminResets: 0, adminPendingSignins: 0 })
  })
})
