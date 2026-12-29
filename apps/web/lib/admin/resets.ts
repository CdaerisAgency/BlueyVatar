import type pg from 'pg'
import { recordAction, type Q } from '../audit-log'
import { inTx } from '../tx'
import { adminActor, RESET_TTL_MS } from './config'
import { activeByEmail, fail, normalizeEmail, ok, type Result } from './accounts'
import { hashPassword, passwordProblem } from './passwords'
import { authenticatorSecret, checkSecondFactor, CODE_MISMATCH } from './second-factor'
import { clearPendingSignIns, revokeAdminSessions } from './session'
import { hashToken, newToken } from './tokens'

const RESET_INVALID = 'This reset link is no longer valid. Request a new one.'

/**
 * Starts a password reset for an active admin with an authenticator and returns the raw token, or null. The caller
 * answers the same way either way, so the form does not reveal which emails are admins. An account with no
 * authenticator gets no link, because a reset cannot finish without a second factor.
 */
export async function startReset(pool: pg.Pool, emailRaw: string, now = new Date()): Promise<string | null> {
  const email = normalizeEmail(emailRaw)
  if (!email) return null
  const admin = await activeByEmail(pool, email)
  if (!admin?.totpSecretEnc) return null
  const token = newToken()
  await inTx(pool, async (c) => {
    await c.query('DELETE FROM admin_password_resets WHERE admin_id = $1', [admin.id])
    await c.query(
      'INSERT INTO admin_password_resets (token_hash, admin_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
      [hashToken(token), admin.id, now, new Date(now.getTime() + RESET_TTL_MS)],
    )
  })
  return token
}

export async function loadReset(q: Q, token: string, now = new Date()): Promise<{ email: string } | null> {
  const { rows } = await q.query<{ email: string }>(
    `SELECT a.email FROM admin_password_resets r JOIN admin_accounts a ON a.id = r.admin_id
      WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > $2 AND a.deleted_at IS NULL`,
    [hashToken(token), now],
  )
  return rows[0] ?? null
}

/**
 * Sets a new password from a reset link. Requires a current authenticator code or an unused recovery code, so a
 * person with only the email cannot take over the account. Ends every session and any sign-in in progress.
 */
export async function completeReset(pool: pg.Pool, token: string, password: string, code: string, now = new Date()): Promise<Result> {
  return inTx<Result>(pool, async (c, abort) => {
    const { rows } = await c.query<{ adminId: number; email: string; totpSecretEnc: string | null }>(
      `SELECT r.admin_id::int AS "adminId", a.email, a.totp_secret_enc AS "totpSecretEnc"
         FROM admin_password_resets r JOIN admin_accounts a ON a.id = r.admin_id
        WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > $2 AND a.deleted_at IS NULL
        FOR UPDATE OF r`,
      [hashToken(token), now],
    )
    const reset = rows[0]
    if (!reset) return abort(fail(RESET_INVALID))
    const problem = passwordProblem(password, reset.email)
    if (problem) return abort(fail(problem))
    if (!(await checkSecondFactor(c, reset.adminId, authenticatorSecret(reset.totpSecretEnc), code, now))) return abort(fail(CODE_MISMATCH))
    const hash = await hashPassword(password)
    await c.query('UPDATE admin_accounts SET password_hash = $2, password_changed_at = $3 WHERE id = $1', [reset.adminId, hash, now])
    await c.query('UPDATE admin_password_resets SET used_at = $2 WHERE token_hash = $1', [hashToken(token), now])
    await revokeAdminSessions(c, reset.adminId, null, now)
    await clearPendingSignIns(c, reset.adminId)
    await recordAction(c, adminActor(reset.adminId), 'admin_password_reset', {})
    return ok(undefined)
  }, { lock: 'admin_accounts' })
}
