import type { Q } from '../audit-log'
import { ADMIN_PENDING_TTL_MS, ADMIN_SESSION_TTL_MS, STEP_UP_MS, type AdminRole } from './config'
import { hashToken, newToken } from './tokens'

export type AdminSession = { id: number; email: string; role: AdminRole; childSafety: boolean; steppedUpAt: Date }

/** Starts an admin session and returns the cookie token. The sign-in itself counts as a fresh second-factor check. */
export async function createAdminSession(q: Q, adminId: number, now = new Date()): Promise<string> {
  const token = newToken()
  await q.query(
    'INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at, stepped_up_at) VALUES ($1, $2, $3, $4, $3)',
    [hashToken(token), adminId, now, new Date(now.getTime() + ADMIN_SESSION_TTL_MS)],
  )
  return token
}

/** The admin behind a live token, with the account's current role and flags, or null. */
export async function readAdminSession(q: Q, token: string | undefined, now = new Date()): Promise<AdminSession | null> {
  if (!token) return null
  const { rows } = await q.query<AdminSession>(
    `SELECT a.id::int AS id, a.email, a.role, a.child_safety AS "childSafety", s.stepped_up_at AS "steppedUpAt"
       FROM admin_sessions s JOIN admin_accounts a ON a.id = s.admin_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND a.deleted_at IS NULL`,
    [hashToken(token), now],
  )
  return rows[0] ?? null
}

export async function revokeAdminSession(q: Q, token: string | undefined, now = new Date()): Promise<void> {
  if (token) await q.query('UPDATE admin_sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(token), now])
}

/** Ends every live session for an admin, except the one whose token is `keep`. */
export async function revokeAdminSessions(q: Q, adminId: number, keep: string | null, now = new Date()): Promise<void> {
  await q.query(
    'UPDATE admin_sessions SET revoked_at = $3 WHERE admin_id = $1 AND revoked_at IS NULL AND token_hash IS DISTINCT FROM $2',
    [adminId, keep ? hashToken(keep) : null, now],
  )
}

/** Marks the session as freshly checked with the authenticator or a recovery code. */
export async function markSteppedUp(q: Q, token: string | undefined, now = new Date()): Promise<void> {
  if (token) {
    await q.query(
      'UPDATE admin_sessions SET stepped_up_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2',
      [hashToken(token), now],
    )
  }
}

export function steppedUpRecently(admin: AdminSession, now = new Date()): boolean {
  return now.getTime() - admin.steppedUpAt.getTime() <= STEP_UP_MS
}

export async function recordSignIn(q: Q, adminId: number, now = new Date()): Promise<void> {
  await q.query('UPDATE admin_accounts SET last_sign_in_at = $2 WHERE id = $1', [adminId, now])
}

/**
 * The state between the password step and the code step. `candidateEnc` is set when the admin still has to enroll an
 * authenticator; the encrypted secret is then the one shown as the QR code and confirmed with the first code.
 */
export async function startPendingSignIn(q: Q, adminId: number, candidateEnc: string | null, now = new Date()): Promise<string> {
  const token = newToken()
  await q.query('DELETE FROM admin_pending_signins WHERE admin_id = $1 OR expires_at <= $2', [adminId, now])
  await q.query(
    'INSERT INTO admin_pending_signins (token_hash, admin_id, totp_candidate_enc, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)',
    [hashToken(token), adminId, candidateEnc, now, new Date(now.getTime() + ADMIN_PENDING_TTL_MS)],
  )
  return token
}

export type PendingSignIn = { adminId: number; candidateEnc: string | null }

export async function readPendingSignIn(q: Q, token: string | undefined, now = new Date()): Promise<PendingSignIn | null> {
  if (!token) return null
  const { rows } = await q.query<PendingSignIn>(
    'SELECT admin_id::int AS "adminId", totp_candidate_enc AS "candidateEnc" FROM admin_pending_signins WHERE token_hash = $1 AND expires_at > $2',
    [hashToken(token), now],
  )
  return rows[0] ?? null
}

export async function endPendingSignIn(q: Q, token: string | undefined): Promise<void> {
  if (token) await q.query('DELETE FROM admin_pending_signins WHERE token_hash = $1', [hashToken(token)])
}

export async function clearPendingSignIns(q: Q, adminId: number): Promise<void> {
  await q.query('DELETE FROM admin_pending_signins WHERE admin_id = $1', [adminId])
}
