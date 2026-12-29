import { decryptJson, encryptJson } from '@blueyvatar/core/verification'
import type pg from 'pg'
import { recordAction, type Q } from '../audit-log'
import { inTx } from '../tx'
import { adminActor, INVITE_TTL_MS, type AdminRole } from './config'
import { activeByEmail, activeById, fail, normalizeEmail, ok, type Result } from './accounts'
import { hashPassword, passwordProblem } from './passwords'
import { newTotpSecret, otpauthUri } from './totp'
import { CODE_MISMATCH, consumeTotp } from './second-factor'
import { newRecoveryCodes, storeRecoveryCodes } from './recovery'
import { clearPendingSignIns, revokeAdminSessions } from './session'
import { newToken, hashToken } from './tokens'

const INVALID_INVITE = 'This invite link is no longer valid. Ask an owner for a new one.'

/** `setup` is true for a link an owner sent to reset an existing admin's authenticator. */
export type InviteView = { email: string; role: AdminRole; setup: boolean; hasPassword: boolean; secret: string | null }

export type OpenInvite = { id: number; email: string; role: AdminRole; setup: boolean; createdAt: Date; expiresAt: Date }

/**
 * Creates an invite and returns its raw token once. A new invite for the same email replaces the open one.
 * The caller emails the link and also shows it to the owner on screen.
 */
export async function createInvite(pool: pg.Pool, ownerId: number, emailRaw: string, role: AdminRole, now = new Date()): Promise<Result<{ token: string; email: string }>> {
  const email = normalizeEmail(emailRaw)
  if (!email) return fail('Enter a valid email address.')
  return inTx<Result<{ token: string; email: string }>>(pool, async (c, abort) => {
    if (await activeByEmail(c, email)) return abort(fail('An admin account already uses that email.'))
    await c.query(
      'UPDATE admin_invites SET revoked_at = $2, password_hash = NULL, totp_candidate_enc = NULL WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL',
      [email, now],
    )
    const token = newToken()
    await c.query(
      'INSERT INTO admin_invites (token_hash, email, role, invited_by, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [hashToken(token), email, role, adminActor(ownerId), now, new Date(now.getTime() + INVITE_TTL_MS)],
    )
    await recordAction(c, adminActor(ownerId), 'admin_invite', { detail: { role } })
    return ok({ token, email })
  }, { lock: 'admin_accounts' })
}

export async function listOpenInvites(q: Q, now = new Date()): Promise<OpenInvite[]> {
  const { rows } = await q.query<OpenInvite>(
    `SELECT id::int AS id, email, role, admin_id IS NOT NULL AS setup, created_at AS "createdAt", expires_at AS "expiresAt"
       FROM admin_invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > $1 ORDER BY created_at DESC`,
    [now],
  )
  return rows
}

/** Revokes an open invite or setup link and clears the password and candidate secret it held. */
export async function revokeInvite(pool: pg.Pool, ownerId: number, inviteId: number, now = new Date()): Promise<Result> {
  return inTx<Result>(pool, async (c, abort) => {
    const { rowCount } = await c.query(
      'UPDATE admin_invites SET revoked_at = $2, password_hash = NULL, totp_candidate_enc = NULL WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL',
      [inviteId, now],
    )
    if (rowCount !== 1) return abort(fail('That invite is no longer open.'))
    await recordAction(c, adminActor(ownerId), 'admin_invite_revoke', { detail: { inviteId } })
    return ok(undefined)
  })
}

/**
 * Clears another admin's authenticator and recovery codes, ends their sessions and open forgot-password links, and
 * returns a setup link valid for 24 hours. Until that link is used the admin cannot sign in, because the password
 * step refuses accounts with no authenticator. Owners cannot reset their own authenticator.
 */
export async function resetAuthenticator(pool: pg.Pool, ownerId: number, targetId: number, now = new Date()): Promise<Result<{ token: string; email: string }>> {
  if (targetId === ownerId) return fail('Ask another owner to reset your authenticator.')
  return inTx<Result<{ token: string; email: string }>>(pool, async (c, abort) => {
    const target = await activeById(c, targetId)
    if (!target) return abort(fail('That admin account no longer exists.'))
    await c.query('UPDATE admin_accounts SET totp_secret_enc = NULL WHERE id = $1', [targetId])
    await c.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [targetId])
    await c.query('DELETE FROM admin_password_resets WHERE admin_id = $1', [targetId])
    await clearPendingSignIns(c, targetId)
    await revokeAdminSessions(c, targetId, null, now)
    await c.query(
      'UPDATE admin_invites SET revoked_at = $2, password_hash = NULL, totp_candidate_enc = NULL WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL',
      [target.email, now],
    )
    const token = newToken()
    await c.query(
      'INSERT INTO admin_invites (token_hash, email, role, invited_by, admin_id, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [hashToken(token), target.email, target.role, adminActor(ownerId), targetId, now, new Date(now.getTime() + INVITE_TTL_MS)],
    )
    await recordAction(c, adminActor(ownerId), 'admin_authenticator_reset', { detail: { adminId: targetId } })
    return ok({ token, email: target.email })
  }, { lock: 'admin_accounts' })
}

/**
 * The open invite behind a link, or null. `secret` is the candidate authenticator secret, present only after the
 * password step, so the page can show the QR code again on reload.
 */
export async function loadInvite(q: Q, token: string, now = new Date()): Promise<InviteView | null> {
  const { rows } = await q.query<{ email: string; role: AdminRole; setup: boolean; hasPassword: boolean; candidateEnc: string | null }>(
    `SELECT email, role, admin_id IS NOT NULL AS setup, password_hash IS NOT NULL AS "hasPassword", totp_candidate_enc AS "candidateEnc"
       FROM admin_invites WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2`,
    [hashToken(token), now],
  )
  const row = rows[0]
  if (!row) return null
  return {
    email: row.email,
    role: row.role,
    setup: row.setup,
    hasPassword: row.hasPassword,
    secret: row.candidateEnc ? decryptJson<string>(row.candidateEnc) : null,
  }
}

/** Password step. Stores the hash and a new candidate authenticator secret; the invite is not complete until a code is confirmed. */
export async function setInvitePassword(pool: pg.Pool, token: string, password: string, now = new Date()): Promise<Result> {
  const invite = await loadInvite(pool, token, now)
  if (!invite || invite.hasPassword) return fail(INVALID_INVITE)
  const problem = passwordProblem(password, invite.email)
  if (problem) return fail(problem)
  const hash = await hashPassword(password)
  const { rowCount } = await pool.query(
    `UPDATE admin_invites SET password_hash = $2, totp_candidate_enc = $3
      WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $4 AND password_hash IS NULL`,
    [hashToken(token), hash, encryptJson(newTotpSecret()), now],
  )
  return rowCount === 1 ? ok(undefined) : fail(INVALID_INVITE)
}

export type AcceptedInvite = { adminId: number; codes: string[] }

/**
 * Confirmation step. For a new invite, creates the account with the invite's password and authenticator secret. For a
 * setup link, writes the same password and secret onto the existing account and ends its other sessions. Checks the
 * first code, issues fresh recovery codes, and marks the invite used with its secrets cleared. A wrong code rolls back
 * everything.
 */
export async function acceptInvite(pool: pg.Pool, token: string, code: string, now = new Date()): Promise<Result<AcceptedInvite>> {
  return inTx<Result<AcceptedInvite>>(pool, async (c, abort) => {
    const { rows } = await c.query<{ email: string; role: AdminRole; invitedBy: string; adminId: number | null; passwordHash: string; candidateEnc: string }>(
      `SELECT email, role, invited_by AS "invitedBy", admin_id::int AS "adminId", password_hash AS "passwordHash", totp_candidate_enc AS "candidateEnc"
         FROM admin_invites
        WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2
          AND password_hash IS NOT NULL AND totp_candidate_enc IS NOT NULL
        FOR UPDATE`,
      [hashToken(token), now],
    )
    const invite = rows[0]
    if (!invite) return abort(fail(INVALID_INVITE))
    const secret = decryptJson<string>(invite.candidateEnc)
    let adminId: number
    if (invite.adminId === null) {
      if (await activeByEmail(c, invite.email)) return abort(fail('An admin account already uses that email.'))
      const { rows: created } = await c.query<{ id: number }>(
        `INSERT INTO admin_accounts (email, role, password_hash, totp_secret_enc, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::int AS id`,
        [invite.email, invite.role, invite.passwordHash, invite.candidateEnc, invite.invitedBy, now],
      )
      adminId = created[0]!.id
    } else {
      if (!(await activeById(c, invite.adminId))) return abort(fail(INVALID_INVITE))
      adminId = invite.adminId
      await c.query(
        'UPDATE admin_accounts SET password_hash = $2, totp_secret_enc = $3, password_changed_at = $4 WHERE id = $1',
        [adminId, invite.passwordHash, invite.candidateEnc, now],
      )
    }
    if (!(await consumeTotp(c, adminId, secret, code, now))) return abort(fail(CODE_MISMATCH))
    const codes = newRecoveryCodes()
    await storeRecoveryCodes(c, adminId, codes)
    if (invite.adminId !== null) {
      await clearPendingSignIns(c, adminId)
      await revokeAdminSessions(c, adminId, null, now)
    }
    await c.query('UPDATE admin_invites SET used_at = $2, password_hash = NULL, totp_candidate_enc = NULL WHERE token_hash = $1', [hashToken(token), now])
    await recordAction(c, adminActor(adminId), 'admin_invite_accept', { detail: { role: invite.role, setup: invite.adminId !== null } })
    return ok({ adminId, codes })
  }, { lock: 'admin_accounts' })
}

/** The otpauth URI for the candidate secret, for the QR code and manual entry. */
export function inviteOtpauth(email: string, secret: string): string {
  return otpauthUri({ issuer: 'BlueyVatar admin', account: email, secret })
}
