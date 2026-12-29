import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { digestRecipients, runModerationDigest } from './moderation-digest.js'

const url = process.env.TEST_DATABASE_URL
const schema = `t_digest_${process.pid}_${Date.now()}`
const NOW = new Date('2026-11-07T14:00:00Z')
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000)
const ENV = { MODERATION_DIGEST_TO: 'owner@example.test', PUBLIC_URL: 'https://blueyvatar.test', MODERATION_SLA_HOURS: 'critical=4,high=24' }

describe.skipIf(!url)('moderation digest', () => {
  let pool: pg.Pool
  const send = vi.fn(async (_m: { to: string; subject: string; text: string }) => {})
  const sender = { send }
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
  beforeEach(async () => {
    send.mockClear()
    await pool.query('DELETE FROM moderation_digest_recipients; DELETE FROM moderation_digest_runs; DELETE FROM case_signals; DELETE FROM review_cases; DELETE FROM reports; DELETE FROM upload_scan_events; DELETE FROM notice_emails; DELETE FROM admin_accounts')
  })
  const report = (did: string, reason: string, at: Date) =>
    pool.query("INSERT INTO reports (target_did, source, reason, ip_hash, reporter_contact, created_at) VALUES ($1, 'avatar', $2, 'h', 'reporter@secret.test', $3)", [did, reason, at])

  it('sends counts for the last day, with the Cloudflare note and a portal link, and no identifiers or images', async () => {
    await report('did:plc:one', 'spam', ago(2))
    await report('did:plc:one', 'spam', ago(1))
    await report('did:plc:two', 'illegal', ago(3))
    await report('did:plc:old', 'harassment', ago(60))
    const scan = (service: string, outcome: string, at: Date) => pool.query("INSERT INTO upload_scan_events (did, service, outcome, flags, created_at) VALUES ('did:plc:scan', $1, $2, '{}', $3)", [service, outcome, at])
    await scan('photodna', 'match', ago(5))
    await scan('photodna', 'match', ago(6))
    await scan('photodna', 'match', ago(80))
    await scan('other', 'outage_blocked', ago(2))
    await scan('photodna', 'outage_allowed', ago(2))
    await pool.query("INSERT INTO reports (target_did, source, reason, ip_hash, origin, label_key, created_at) VALUES ('did:plc:lab', 'avatar', 'explicit', 'label', 'label', 'did:plc:labeler|at://did:plc:lab/app.bsky.actor.profile/self|porn', $1)", [ago(4)])
    await pool.query("INSERT INTO review_cases (dedupe_key, subject_did, severity, status, opened_at) VALUES ('cid:bafyescalated', 'did:plc:esc', 'high', 'escalated', $1)", [ago(40)])
    expect(await runModerationDigest(pool, sender, ENV, NOW)).toBe('sent')
    expect(send).toHaveBeenCalledTimes(1)
    const { to, subject, text } = send.mock.calls[0]![0]
    expect(to).toBe('owner@example.test')
    expect(subject).toContain('3 new reports')
    for (const part of ['spam: 2', 'illegal: 1', 'photodna, match: 2', 'other, outage_blocked: 1', 'Upload rejections: 3', 'Uploads allowed while the scanner was down: 1', 'Cases opened by labels: 1', 'Escalations waiting: 1',
      'Child-safety cases open (restricted queue): 1', 'SLA breaches (open and past due): 2', 'Oldest open case:', 'Cloudflare CSAM Scanning Tool', 'https://dash.cloudflare.com/', 'https://blueyvatar.test/admin']) {
      expect(text).toContain(part)
    }
    expect(text).not.toMatch(/did:|bafy|reporter@secret|owner@example|<img/)
    expect(text).not.toContain('harassment')
    expect((await pool.query('SELECT sent FROM moderation_digest_runs')).rows).toEqual([{ sent: true }])
  })

  it('sends once a day and not before the configured hour', async () => {
    await report('did:plc:one', 'spam', ago(1))
    expect(await runModerationDigest(pool, sender, { ...ENV, MODERATION_DIGEST_HOUR_UTC: '15' }, NOW)).toBe('early')
    expect(await runModerationDigest(pool, sender, ENV, NOW)).toBe('sent')
    expect(await runModerationDigest(pool, sender, ENV, new Date(NOW.getTime() + 3_600_000))).toBe('already')
    expect(send).toHaveBeenCalledTimes(1)
    expect(await runModerationDigest(pool, sender, ENV, new Date(NOW.getTime() + 24 * 3_600_000))).toBe('sent')
  })

  it('skips when everything is zero unless told to always send', async () => {
    expect(await runModerationDigest(pool, sender, ENV, NOW)).toBe('quiet')
    expect(send).not.toHaveBeenCalled()
    await pool.query('DELETE FROM moderation_digest_runs')
    expect(await runModerationDigest(pool, sender, { ...ENV, MODERATION_DIGEST_ALWAYS: 'true' }, NOW)).toBe('sent')
    expect(send.mock.calls[0]![0].text).toContain('New reports: 0')
  })

  it('releases the day when sending fails, so the next check retries', async () => {
    await report('did:plc:one', 'spam', ago(1))
    send.mockRejectedValueOnce(new Error('down'))
    expect(await runModerationDigest(pool, sender, ENV, NOW)).toBe('failed')
    expect(await runModerationDigest(pool, sender, ENV, NOW)).toBe('sent')
  })

  it('mails each recipient once when a later address fails, and retries only the unsent ones', async () => {
    await report('did:plc:one', 'spam', ago(1))
    const env = { ...ENV, MODERATION_DIGEST_TO: 'a@example.test, b@example.test' }
    send.mockImplementationOnce(async () => {}).mockRejectedValueOnce(new Error('down'))
    expect(await runModerationDigest(pool, sender, env, NOW)).toBe('failed')
    expect(await runModerationDigest(pool, sender, env, NOW)).toBe('sent')
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(['a@example.test', 'b@example.test', 'b@example.test'])
  })

  it('defaults to all active owners, in id order', async () => {
    await pool.query(`INSERT INTO admin_accounts (email, role, created_by, deleted_at) VALUES ('gone@example.test', 'owner', 'cli', now())`)
    await pool.query(`INSERT INTO admin_accounts (email, role, created_by) VALUES ('staff@example.test', 'admin', 'cli')`)
    await pool.query(`INSERT INTO admin_accounts (email, role, created_by) VALUES ('first-owner@example.test', 'owner', 'cli'), ('second-owner@example.test', 'owner', 'cli')`)
    expect(await digestRecipients(pool, {})).toEqual(['first-owner@example.test', 'second-owner@example.test'])
    expect(await digestRecipients(pool, { MODERATION_DIGEST_TO: 'a@example.test, b@example.test, nope' })).toEqual(['a@example.test', 'b@example.test'])
    await report('did:plc:one', 'spam', ago(1))
    expect(await runModerationDigest(pool, sender, { PUBLIC_URL: ENV.PUBLIC_URL }, NOW)).toBe('sent')
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(['first-owner@example.test', 'second-owner@example.test'])
  })

  it('does not send without a recipient', async () => {
    await report('did:plc:one', 'spam', ago(1))
    expect(await runModerationDigest(pool, sender, {}, NOW)).toBe('no_recipient')
    expect(send).not.toHaveBeenCalled()
  })

  it('mails an address once when it is listed twice in different case', async () => {
    await report('did:plc:one', 'spam', ago(1))
    expect(await runModerationDigest(pool, sender, { ...ENV, MODERATION_DIGEST_TO: 'Owner@example.test, owner@example.test' }, NOW)).toBe('sent')
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(['Owner@example.test'])
  })

  it('drops recipient rows older than 30 days when a run starts', async () => {
    await report('did:plc:one', 'spam', ago(1))
    await pool.query("INSERT INTO moderation_digest_recipients (run_day, recipient_key) VALUES ('2026-09-30', 'old'), ('2026-10-10', 'recent')")
    expect(await runModerationDigest(pool, sender, ENV, NOW)).toBe('sent')
    expect((await pool.query('SELECT run_day::text AS run_day FROM moderation_digest_recipients ORDER BY run_day')).rows).toEqual([{ run_day: '2026-10-10' }, { run_day: '2026-11-07' }])
  })
})
