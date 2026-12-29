'use server'

import { redirect } from 'next/navigation'
import type { CodeStepState } from '../../../lib/admin/admin-form-state'
import { changePassword, regenerateRecoveryCodes, signOutEverywhere } from '../../../lib/admin/accounts'
import { countSignInFailure, signInLocked, to } from '../../../lib/admin/form-helpers'
import { adminToken, clearAdminCookie, requireAdmin } from '../../../lib/admin/guard'

const PROFILE = '/admin/profile'

/** Changes the signed-in admin's password. Other sessions end; this one stays signed in. */
export async function changePasswordAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireAdmin()
  const wait = await signInLocked(admin.email)
  if (wait) return to(PROFILE, 'msg', wait)
  const next = String(form.get('next') ?? '')
  if (next !== String(form.get('confirm') ?? '')) return to(PROFILE, 'msg', 'The new passwords do not match.')
  const token = (await adminToken()) ?? ''
  const result = await changePassword(pool, admin.id, String(form.get('current') ?? ''), next, token)
  if (!result.ok) {
    await countSignInFailure(admin.email)
    return to(PROFILE, 'msg', result.message)
  }
  return to(PROFILE, 'msg', 'Password changed. Your other sessions were signed out.')
}

/** Ends every session for this admin, this browser included, then sends them to sign in again. */
export async function signOutEverywhereAction(): Promise<void> {
  const { admin, pool } = await requireAdmin()
  await signOutEverywhere(pool, admin.id)
  await clearAdminCookie()
  return redirect('/admin/login?msg=' + encodeURIComponent('You were signed out everywhere.'))
}

/**
 * Replaces the recovery codes. Needs a current authenticator code or an unused recovery code, so a stolen session
 * alone cannot mint new codes. The old codes stop working.
 */
export async function regenerateCodesAction(_prev: CodeStepState, form: FormData): Promise<CodeStepState> {
  const { admin, pool } = await requireAdmin()
  const result = await regenerateRecoveryCodes(pool, admin.id, String(form.get('code') ?? ''))
  if (!result.ok) return { errors: { code: result.message } }
  return { codes: result.value }
}
