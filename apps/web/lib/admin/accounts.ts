import { decryptJson } from '@blueyvatar/core/verification'
import type pg from 'pg'
import { recordAction, type Q } from '../audit-log'
import { looksLikeEmail } from '../mask'
import { inTx } from '../tx'
import { adminActor, type AdminRole } from './config'
import { hashPassword, passwordProblem, verifyPassword } from './passwords'
import { newRecoveryCodes, storeRecoveryCodes } from './recovery'
import { CODE_MISMATCH, consumeTotp } from './second-factor'
import { clearPendingSignIns, revokeAdminSessions } from './session'

export type Result<T = void> = { ok: true; value: T } | { ok: false; message: string }
export const ok = <T>(value: T): Result<T> => ({ ok: true, value })
export const fail = (message: string): Result<never> => ({ ok: false, message })

export const LAST_OWNER = 'At least one owner must stay active. Make another admin an owner first.'

export const ENROLL_INVALID = 'This sign-in is no longer valid. Sign in again.'

export type AdminRecord = {
  id: number
  email: string
  role: AdminRole
  childSafety: boolean
  passwordHash: string | null
  totpSecretEnc: string | null
}

export type AdminListRow = {
  id: number
  email: string
  role: AdminRole
  childSafety: boolean
  hasAuthenticator: boolean
  createdAt: Date
  lastSignInAt: Date | null
}

export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase()
  return looksLikeEmail(v) ? v : null
}

const RECORD = `id::int AS id, email, role, child_safety AS "childSafety", password_hash AS "passwordHash", totp_secret_enc AS "totpSecretEnc"`

export async function activeByEmail(q: Q, email: string): Promise<AdminRecord | null> {
  const { rows } = await q.query<AdminRecord>(`SELECT ${RECORD} FROM admin_accounts WHERE email = $1 AND deleted_at IS NULL`, [email])
  return rows[0] ?? null
}

export async function activeById(q: Q, id: number): Promise<AdminRecord | null> {
  const { rows } = await q.query<AdminRecord>(`SELECT ${RECORD} FROM admin_accounts WHERE id = $1 AND deleted_at IS NULL`, [id])
  return rows[0] ?? null
}

export async function listAccounts(q: Q): Promise<AdminListRow[]> {
  const { rows } = await q.query<AdminListRow>(
    `SELECT id::int AS id, email, role, child_safety AS "childSafety", totp_secret_enc IS NOT NULL AS "hasAuthenticator",
            created_at AS "createdAt", last_sign_in_at AS "lastSignInAt"
       FROM admin_accounts WHERE deleted_at IS NULL ORDER BY (role = 'owner') DESC, email`,
  )
  return rows
}

async function otherActiveOwners(q: Q, exceptId: number): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM admin_accounts WHERE role = 'owner' AND deleted_at IS NULL AND id <> $1",
    [exceptId],
  )
  return rows[0]!.n
}

/**
 * Enrolls the authenticator for an admin who has none yet (a new admin, or one an owner reset). Checks the first code, stores the
 * candidate secret and issues recovery codes in one transaction. A wrong code rolls everything back.
 */
export async function enrollAuthenticator(pool: pg.Pool, adminId: number, candidateEnc: string, code: string, now = new Date()): Promise<Result<string[]>> {
  return inTx<Result<string[]>>(pool, async (c, abort) => {
    const admin = await activeById(c, adminId)
    if (!admin || admin.totpSecretEnc) return abort(fail(ENROLL_INVALID))
    if (!(await consumeTotp(c, adminId, decryptJson<string>(candidateEnc), code, now))) return abort(fail(CODE_MISMATCH))
    await c.query('UPDATE admin_accounts SET totp_secret_enc = $2 WHERE id = $1', [adminId, candidateEnc])
    const codes = newRecoveryCodes()
    await storeRecoveryCodes(c, adminId, codes)
    return ok(codes)
  }, { lock: 'admin_accounts' })
}

// Owner-only changes below. Each runs under the admin_accounts lock, so the last-owner count sees one state.

export async function setRole(pool: pg.Pool, ownerId: number, targetId: number, role: AdminRole): Promise<Result> {
  return inTx<Result>(pool, async (c, abort) => {
    const target = await activeById(c, targetId)
    if (!target) return abort(fail('That admin account no longer exists.'))
    if (target.role === role) return ok(undefined)
    if (target.role === 'owner' && (await otherActiveOwners(c, targetId)) === 0) return abort(fail(LAST_OWNER))
    await c.query('UPDATE admin_accounts SET role = $2 WHERE id = $1', [targetId, role])
    await recordAction(c, adminActor(ownerId), 'admin_role_change', { detail: { adminId: targetId, from: target.role, to: role } })
    return ok(undefined)
  }, { lock: 'admin_accounts' })
}

export async function setChildSafety(pool: pg.Pool, ownerId: number, targetId: number, on: boolean): Promise<Result> {
  return inTx<Result>(pool, async (c, abort) => {
    const target = await activeById(c, targetId)
    if (!target) return abort(fail('That admin account no longer exists.'))
    if (target.childSafety === on) return ok(undefined)
    await c.query('UPDATE admin_accounts SET child_safety = $2 WHERE id = $1', [targetId, on])
    await recordAction(c, adminActor(ownerId), 'admin_child_safety_change', { detail: { adminId: targetId, to: on } })
    return ok(undefined)
  }, { lock: 'admin_accounts' })
}

/** Clears another admin's authenticator and recovery codes. They enroll again at their next sign-in. */
export async function resetAuthenticator(pool: pg.Pool, ownerId: number, targetId: number): Promise<Result> {
  if (targetId === ownerId) return fail('Change your own authenticator from your account page.')
  return inTx<Result>(pool, async (c, abort) => {
    if (!(await activeById(c, targetId))) return abort(fail('That admin account no longer exists.'))
    await c.query('UPDATE admin_accounts SET totp_secret_enc = NULL WHERE id = $1', [targetId])
    await c.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [targetId])
    await clearPendingSignIns(c, targetId)
    await revokeAdminSessions(c, targetId, null)
    await recordAction(c, adminActor(ownerId), 'admin_authenticator_reset', { detail: { adminId: targetId } })
    return ok(undefined)
  }, { lock: 'admin_accounts' })
}

/** Soft delete. Clears the password and authenticator so nothing about the account can sign in again. */
export async function removeAdmin(pool: pg.Pool, ownerId: number, targetId: number): Promise<Result> {
  return inTx<Result>(pool, async (c, abort) => {
    const target = await activeById(c, targetId)
    if (!target) return abort(fail('That admin account no longer exists.'))
    if (target.role === 'owner' && (await otherActiveOwners(c, targetId)) === 0) return abort(fail(LAST_OWNER))
    await c.query(
      'UPDATE admin_accounts SET deleted_at = now(), deleted_by = $2, password_hash = NULL, totp_secret_enc = NULL WHERE id = $1',
      [targetId, adminActor(ownerId)],
    )
    await c.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [targetId])
    await clearPendingSignIns(c, targetId)
    await revokeAdminSessions(c, targetId, null)
    await recordAction(c, adminActor(ownerId), 'admin_remove', { detail: { adminId: targetId } })
    return ok(undefined)
  }, { lock: 'admin_accounts' })
}

// Self-service changes below, made from the admin's own account page.

/** Checks the current password, then sets the new one and ends every other session. `keepToken` is this session. */
export async function changePassword(pool: pg.Pool, adminId: number, current: string, next: string, keepToken: string): Promise<Result> {
  const row = await activeById(pool, adminId)
  if (!row?.passwordHash || !(await verifyPassword(current, row.passwordHash))) return fail('The current password is not right.')
  const problem = passwordProblem(next, row.email)
  if (problem) return fail(problem)
  const hash = await hashPassword(next)
  await inTx(pool, async (c) => {
    await c.query('UPDATE admin_accounts SET password_hash = $2, password_changed_at = now() WHERE id = $1', [adminId, hash])
    await revokeAdminSessions(c, adminId, keepToken)
    await recordAction(c, adminActor(adminId), 'admin_password_change', {})
  })
  return ok(undefined)
}

/** Replaces the admin's recovery codes. Returns the new codes once; only their keyed hashes are stored. */
export async function regenerateRecoveryCodes(pool: pg.Pool, adminId: number): Promise<string[]> {
  const codes = newRecoveryCodes()
  await inTx(pool, async (c) => {
    await storeRecoveryCodes(c, adminId, codes)
    await recordAction(c, adminActor(adminId), 'admin_recovery_regenerate', {})
  })
  return codes
}
