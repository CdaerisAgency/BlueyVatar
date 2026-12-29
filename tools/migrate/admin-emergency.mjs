// Emergency admin access (issue #483). Run it inside the production container, where the web app's
// DATABASE_URL and PUBLIC_URL are set:
//   fly ssh console -a <web app> -C "node tools/migrate/admin-emergency.mjs create-owner <email>"
//   fly ssh console -a <web app> -C "node tools/migrate/admin-emergency.mjs reset-owner <email>"
//
// create-owner works only while no active owner exists. It prints a sign-up link valid for 24 hours.
// reset-owner clears the owner's authenticator and recovery codes, ends their sessions, and prints a
// 24-hour setup link, the same kind an owner sends from the Admins page. The owner chooses a new password
// on that link and scans a new authenticator. In the app, an owner cannot reset their own authenticator; use this command.
// The link is printed once, to this terminal, and is never stored in plain text.
import { createHash, randomBytes } from 'node:crypto'
import pg from 'pg'

// Mirrors DEFAULT_SITE_URL in apps/web/lib/site.ts, used when PUBLIC_URL is unset or not an http(s) URL.
const DEFAULT_SITE_URL = 'https://blueyvatar.com'
const INVITE_TTL_MS = 24 * 60 * 60 * 1000
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USAGE = 'usage: node tools/migrate/admin-emergency.mjs create-owner|reset-owner <email>'

const fail = (message) => {
  console.error(message)
  process.exit(1)
}

const [command, rawEmail] = process.argv.slice(2)
if (command !== 'create-owner' && command !== 'reset-owner') fail(USAGE)
const email = (rawEmail ?? '').trim().toLowerCase()
if (!EMAIL.test(email)) fail('Enter a valid email address.')
const url = process.env.DATABASE_URL
if (!url) fail('DATABASE_URL is not set.')

const publicUrl = (process.env.PUBLIC_URL ?? '').trim().replace(/\/+$/, '')
const origin = /^https?:\/\//.test(publicUrl) ? publicUrl : DEFAULT_SITE_URL

const newToken = () => randomBytes(32).toString('base64url')
const hashToken = (token) => createHash('sha256').update(token).digest('hex')

const refuse = (message) => ({ ok: false, message })

async function audit(c, detail, now) {
  await c.query("INSERT INTO admin_actions (actor, action, detail, created_at) VALUES ('cli', 'admin_emergency', $1, $2)", [
    JSON.stringify({ command, ...detail }),
    now,
  ])
}

async function createOwner(c, now) {
  const { rows: owners } = await c.query("SELECT 1 FROM admin_accounts WHERE role = 'owner' AND deleted_at IS NULL LIMIT 1")
  if (owners.length) return refuse('An active owner already exists. Use reset-owner to recover an owner account.')
  const { rows: taken } = await c.query('SELECT 1 FROM admin_accounts WHERE email = $1 AND deleted_at IS NULL', [email])
  if (taken.length) return refuse('An admin account already uses that email. Use reset-owner only for an owner account.')
  await c.query('UPDATE admin_invites SET revoked_at = $2 WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL', [email, now])
  const token = newToken()
  await c.query(
    "INSERT INTO admin_invites (token_hash, email, role, invited_by, created_at, expires_at) VALUES ($1, $2, 'owner', 'cli', $3, $4)",
    [hashToken(token), email, now, new Date(now.getTime() + INVITE_TTL_MS)],
  )
  await audit(c, { role: 'owner' }, now)
  return { ok: true, path: `/admin/invite/${token}`, note: 'Sign-up link, valid for 24 hours' }
}

async function resetOwner(c, now) {
  const { rows } = await c.query(
    "SELECT id::int AS id FROM admin_accounts WHERE email = $1 AND role = 'owner' AND deleted_at IS NULL FOR UPDATE",
    [email],
  )
  const owner = rows[0]
  if (!owner) return refuse('No active owner account uses that email.')
  await c.query('UPDATE admin_accounts SET totp_secret_enc = NULL WHERE id = $1', [owner.id])
  await c.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [owner.id])
  await c.query('DELETE FROM admin_pending_signins WHERE admin_id = $1', [owner.id])
  await c.query('UPDATE admin_sessions SET revoked_at = $2 WHERE admin_id = $1 AND revoked_at IS NULL', [owner.id, now])
  await c.query('DELETE FROM admin_password_resets WHERE admin_id = $1', [owner.id])
  await c.query(
    'UPDATE admin_invites SET revoked_at = $2, password_hash = NULL, totp_candidate_enc = NULL WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL',
    [email, now],
  )
  const token = newToken()
  await c.query(
    "INSERT INTO admin_invites (token_hash, email, role, invited_by, admin_id, created_at, expires_at) VALUES ($1, $2, 'owner', 'cli', $3, $4, $5)",
    [hashToken(token), email, owner.id, now, new Date(now.getTime() + INVITE_TTL_MS)],
  )
  await audit(c, { adminId: owner.id }, now)
  return { ok: true, path: `/admin/invite/${token}`, note: 'Setup link, valid for 24 hours. The authenticator and recovery codes are cleared' }
}

const pool = new pg.Pool({ connectionString: url, max: 1 })
const c = await pool.connect()
try {
  const now = new Date()
  await c.query('BEGIN')
  // Same advisory lock the app takes for admin account changes (inTx with lock 'admin_accounts').
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admin_accounts'])
  const result = command === 'create-owner' ? await createOwner(c, now) : await resetOwner(c, now)
  if (!result.ok) {
    await c.query('ROLLBACK')
    fail(result.message)
  }
  await c.query('COMMIT')
  console.log(`${result.note}, shown once. Open it in a browser:`)
  console.log(`${origin}${result.path}`)
} catch (err) {
  await c.query('ROLLBACK').catch(() => {})
  fail(`Emergency command failed: ${err.message}`)
} finally {
  c.release()
  await pool.end()
}
