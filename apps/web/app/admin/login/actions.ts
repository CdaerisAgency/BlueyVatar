'use server'

import type pg from 'pg'
import { notFound, redirect } from 'next/navigation'
import { getPool } from '../../../lib/pool'
import { activeByEmail, activeById, normalizeEmail } from '../../../lib/admin/accounts'
import { countSignInFailure, signInLocked, to } from '../../../lib/admin/form-helpers'
import { adminToken, clearPendingCookie, pendingToken, setAdminCookie, setPendingCookie } from '../../../lib/admin/guard'
import { CODE_MISMATCH, authenticatorSecret, checkSecondFactor } from '../../../lib/admin/second-factor'
import { verifyAbsent, verifyPassword } from '../../../lib/admin/passwords'
import { createAdminSession, endPendingSignIn, readPendingSignIn, recordSignIn, revokeAdminSession, startPendingSignIn } from '../../../lib/admin/session'

const BAD_LOGIN = 'Email or password did not match.'
const NO_AUTHENTICATOR = 'Your authenticator was reset. Use the setup link an owner sent you.'

/**
 * Opens the admin session cookie, ends the pending sign-in, and records the sign-in time. A session already in this
 * browser is revoked first, so a sign-in never leaves an older session token valid.
 */
async function startSession(pool: pg.Pool, adminId: number): Promise<void> {
  await revokeAdminSession(pool, await adminToken())
  const token = await createAdminSession(pool, adminId)
  await endPendingSignIn(pool, await pendingToken())
  await clearPendingCookie()
  await recordSignIn(pool, adminId)
  await setAdminCookie(token)
}

/**
 * First step of admin sign-in: email and password. An account with no authenticator (a reset is waiting for its setup
 * link) is refused here and counts as a failed attempt, so the password step cannot be used to probe such accounts.
 */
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
  if (!admin.totpSecretEnc) {
    await countSignInFailure(email)
    return to('/admin/login', 'error', NO_AUTHENTICATOR)
  }
  await setPendingCookie(await startPendingSignIn(pool, admin.id))
  return redirect('/admin/login/code')
}

/** Second step: a six-digit code or a recovery code. */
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

/** Drops the pending sign-in so the admin can start again from the password step. */
export async function cancelSignInAction(): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  await endPendingSignIn(pool, await pendingToken())
  await clearPendingCookie()
  return redirect('/admin/login')
}
