'use server'

import type pg from 'pg'
import { notFound, redirect } from 'next/navigation'
import { encryptJson } from '@blueyvatar/core/verification'
import { getPool } from '../../../lib/pool'
import { activeByEmail, activeById, enrollAuthenticator, ENROLL_INVALID, normalizeEmail } from '../../../lib/admin/accounts'
import type { CodeStepState } from '../../../lib/admin/admin-form-state'
import { countSignInFailure, signInLocked, to } from '../../../lib/admin/form-helpers'
import { clearPendingCookie, pendingToken, setAdminCookie, setPendingCookie } from '../../../lib/admin/guard'
import { CODE_MISMATCH, authenticatorSecret, checkSecondFactor } from '../../../lib/admin/second-factor'
import { verifyAbsent, verifyPassword } from '../../../lib/admin/passwords'
import { createAdminSession, endPendingSignIn, readPendingSignIn, recordSignIn, startPendingSignIn } from '../../../lib/admin/session'
import { newTotpSecret } from '../../../lib/admin/totp'

const BAD_LOGIN = 'Email or password did not match.'

/** Opens the admin session cookie, ends the pending sign-in, and records the sign-in time. */
async function startSession(pool: pg.Pool, adminId: number): Promise<void> {
  const token = await createAdminSession(pool, adminId)
  await endPendingSignIn(pool, await pendingToken())
  await clearPendingCookie()
  await recordSignIn(pool, adminId)
  await setAdminCookie(token)
}

/** First step of admin sign-in: email and password. Admins without an authenticator go on to enroll one. */
export async function passwordStepAction(form: FormData): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  const email = normalizeEmail(String(form.get('email') ?? '')) ?? ''
  const wait = await signInLocked(email)
  if (wait) return to('/admin/login', 'error', wait)
  const password = String(form.get('password') ?? '')
  const admin = email ? await activeByEmail(pool, email) : null
  if (!admin?.passwordHash) await verifyAbsent(password)
  const passOk = !!admin?.passwordHash && (await verifyPassword(password, admin.passwordHash))
  if (!admin || !passOk) {
    await countSignInFailure(email)
    return to('/admin/login', 'error', BAD_LOGIN)
  }
  const enrolled = admin.totpSecretEnc !== null
  const candidate = enrolled ? null : encryptJson(newTotpSecret())
  await setPendingCookie(await startPendingSignIn(pool, admin.id, candidate))
  return redirect(enrolled ? '/admin/login/code' : '/admin/login/enroll')
}

/** Second step for an admin who already has an authenticator: a six-digit code or a recovery code. */
export async function codeStepAction(form: FormData): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  const pending = await readPendingSignIn(pool, await pendingToken())
  const admin = pending ? await activeById(pool, pending.adminId) : null
  if (!admin) return redirect('/admin/login')
  const wait = await signInLocked(admin.email)
  if (wait) return to('/admin/login/code', 'error', wait)
  const ok = await checkSecondFactor(pool, admin.id, authenticatorSecret(admin.totpSecretEnc), String(form.get('code') ?? ''))
  if (!ok) {
    await countSignInFailure(admin.email)
    return to('/admin/login/code', 'error', CODE_MISMATCH)
  }
  await startSession(pool, admin.id)
  return redirect('/admin')
}

/** Confirms the first code for an authenticator the admin has just scanned. Success issues the recovery codes and signs in. */
export async function enrollStepAction(_prev: CodeStepState, form: FormData): Promise<CodeStepState> {
  const pool = getPool()
  if (!pool) return notFound()
  const pending = await readPendingSignIn(pool, await pendingToken())
  if (!pending?.candidateEnc) return { formError: ENROLL_INVALID }
  const admin = await activeById(pool, pending.adminId)
  if (!admin) return { formError: ENROLL_INVALID }
  const wait = await signInLocked(admin.email)
  if (wait) return { formError: wait }
  const result = await enrollAuthenticator(pool, admin.id, pending.candidateEnc, String(form.get('code') ?? ''))
  if (!result.ok) {
    await countSignInFailure(admin.email)
    return { errors: { code: result.message } }
  }
  await startSession(pool, admin.id)
  return { codes: result.value }
}

/** Drops the pending sign-in so the admin can start again from the password step. */
export async function cancelSignInAction(): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  await endPendingSignIn(pool, await pendingToken())
  await clearPendingCookie()
  return redirect('/admin/login')
}
