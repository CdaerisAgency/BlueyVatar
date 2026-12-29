'use server'

import type { CodeStepState } from '../../../lib/admin/admin-form-state'
import { changePassword, regenerateRecoveryCodes } from '../../../lib/admin/accounts'
import { countSignInFailure, signInLocked, STEP_UP_NEEDED, to } from '../../../lib/admin/form-helpers'
import { adminToken, requireAdmin } from '../../../lib/admin/guard'
import { steppedUpRecently } from '../../../lib/admin/session'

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

/** Replaces the recovery codes. Requires a recent step-up; the old codes stop working. */
export async function regenerateCodesAction(_prev: CodeStepState, _form: FormData): Promise<CodeStepState> {
  const { admin, pool } = await requireAdmin()
  if (!steppedUpRecently(admin)) return { formError: STEP_UP_NEEDED }
  return { codes: await regenerateRecoveryCodes(pool, admin.id) }
}
