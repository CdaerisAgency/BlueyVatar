'use server'

import { notFound, redirect } from 'next/navigation'
import { getPool } from '../../../../lib/pool'
import type { CodeStepState } from '../../../../lib/admin/admin-form-state'
import { countSignInFailure, signInLocked, to } from '../../../../lib/admin/form-helpers'
import { acceptInvite, setInvitePassword } from '../../../../lib/admin/invites'

/** Sets the password on an invite. The invite page then shows the authenticator setup. */
export async function setInviteePasswordAction(form: FormData): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  const token = String(form.get('token') ?? '')
  const path = `/admin/invite/${encodeURIComponent(token)}`
  const password = String(form.get('password') ?? '')
  if (password !== String(form.get('confirm') ?? '')) return to(path, 'error', 'The two passwords do not match.')
  const result = await setInvitePassword(pool, token, password)
  if (!result.ok) return to(path, 'error', result.message)
  return redirect(path)
}

/** Confirms the first code for the invited authenticator and returns the recovery codes once. Lockouts are keyed by the invite token. */
export async function acceptInviteAction(token: string, _prev: CodeStepState, form: FormData): Promise<CodeStepState> {
  const pool = getPool()
  if (!pool) return notFound()
  const wait = await signInLocked(token)
  if (wait) return { formError: wait }
  const result = await acceptInvite(pool, token, String(form.get('code') ?? ''))
  if (!result.ok) {
    await countSignInFailure(token)
    return { errors: { code: result.message } }
  }
  return { codes: result.value.codes }
}
