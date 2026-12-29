import { decryptJson, encryptJson } from '@blueyvatar/core/verification'
import type pg from 'pg'
import { recordAction, type Q } from '../audit-log'
import { inTx } from '../tx'
import { adminActor, INVITE_TTL_MS, type AdminRole } from './config'
import { activeByEmail, fail, normalizeEmail, ok, type Result } from './accounts'
import { hashPassword, passwordProblem } from './passwords'
import { newTotpSecret, otpauthUri } from './totp'
import { CODE_MISMATCH, consumeTotp } from './second-factor'
import { newRecoveryCodes, storeRecoveryCodes } from './recovery'
import { newToken, hashToken } from './tokens'

const INVALID_INVITE = 'This invite link is no longer valid. Ask an owner for a new one.'

export type InviteView = { email: string; role: AdminRole; hasPassword: boolean; secret: string | null }

export type OpenInvite = { id: number; email: string; role: AdminRole; createdAt: Date; expiresAt: Date }

/**
 * Creates an invite and returns its raw token once. A new invite for the same email replaces the open one.
 * The caller emails the link and also shows it to the owner on screen.
 */
export async function createInvite(pool: pg.Pool, ownerId: number, emailRaw: string, role: AdminRole, now = new Date()): Promise<Result<{ token: string; email: string }>> {
  const email = normalizeEmail(emailRaw)
  if (!email) return fail('Enter a valid email address.')
  return inTx<Result<{ token: string; email: string }>>(pool, async (c, abort) => {
    if (await activeByEmail(c, email)) return abort(fail('An admin account already uses that email.'))
    await c.query('UPDATE admin_invites SET revoked_at = $2 WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL', [email, now])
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
    `SELECT id::int AS id, email, role, created_at AS "createdAt", expires_at AS "expiresAt"
       FROM admin_invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > $1 ORDER BY created_at DESC`,
    [now],
  )
  return rows
}

export async function revokeInvite(pool: pg.Pool, ownerId: number, inviteId: number, now = new Date()): Promise<Result> {
  return inTx<Result>(pool, async (c, abort) => {
    const { rowCount } = await c.query(
      'UPDATE admin_invites SET revoked_at = $2 WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL',
      [inviteId, now],
    )
    if (rowCount !== 1) return abort(fail('That invite is no longer open.'))
    await recordAction(c, adminActor(ownerId), 'admin_invite_revoke', { detail: { inviteId } })
    return ok(undefined)
  })
}

/**
 * The open invite behind a link, or null. `secret` is the candidate authenticator secret, present only after the
 * password step, so the page can show the QR code again on reload.
 */
export async function loadInvite(q: Q, token: string, now = new Date()): Promise<InviteView | null> {
  const { rows } = await q.query<{ email: string; role: AdminRole; hasPassword: boolean; candidateEnc: string | null }>(
    `SELECT email, role, password_hash IS NOT NULL AS "hasPassword", totp_candidate_enc AS "candidateEnc"
       FROM admin_invites WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2`,
    [hashToken(token), now],
  )
  const row = rows[0]
  if (!row) return null
  return {
    email: row.email,
    role: row.role,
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
 * Confirmation step. Creates the account with the invite's password and authenticator secret, checks the first code,
 * issues recovery codes and marks the invite used. A wrong code rolls back everything.
 */
export async function acceptInvite(pool: pg.Pool, token: string, code: string, now = new Date()): Promise<Result<AcceptedInvite>> {
  return inTx<Result<AcceptedInvite>>(pool, async (c, abort) => {
    const { rows } = await c.query<{ email: string; role: AdminRole; invitedBy: string; passwordHash: string; candidateEnc: string }>(
      `SELECT email, role, invited_by AS "invitedBy", password_hash AS "passwordHash", totp_candidate_enc AS "candidateEnc"
         FROM admin_invites
        WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2
          AND password_hash IS NOT NULL AND totp_candidate_enc IS NOT NULL
        FOR UPDATE`,
      [hashToken(token), now],
    )
    const invite = rows[0]
    if (!invite) return abort(fail(INVALID_INVITE))
    if (await activeByEmail(c, invite.email)) return abort(fail('An admin account already uses that email.'))
    const secret = decryptJson<string>(invite.candidateEnc)
    const { rows: created } = await c.query<{ id: number }>(
      `INSERT INTO admin_accounts (email, role, password_hash, totp_secret_enc, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::int AS id`,
      [invite.email, invite.role, invite.passwordHash, invite.candidateEnc, invite.invitedBy, now],
    )
    const adminId = created[0]!.id
    if (!(await consumeTotp(c, adminId, secret, code, now))) return abort(fail(CODE_MISMATCH))
    const codes = newRecoveryCodes()
    await storeRecoveryCodes(c, adminId, codes)
    await c.query('UPDATE admin_invites SET used_at = $2 WHERE token_hash = $1', [hashToken(token), now])
    await recordAction(c, adminActor(adminId), 'admin_invite_accept', { detail: { role: invite.role } })
    return ok({ adminId, codes })
  }, { lock: 'admin_accounts' })
}

/** The otpauth URI for the candidate secret, for the QR code and manual entry. */
export function inviteOtpauth(email: string, secret: string): string {
  return otpauthUri({ issuer: 'BlueyVatar admin', account: email, secret })
}
