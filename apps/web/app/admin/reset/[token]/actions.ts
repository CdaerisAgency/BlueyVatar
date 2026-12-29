'use server'

import { notFound } from 'next/navigation'
import { getPool } from '../../../../lib/pool'
import { to } from '../../../../lib/admin/form-helpers'
import { completeReset } from '../../../../lib/admin/resets'

/** Sets the new password from an emailed reset link. Requires a current factor; existing sessions end. */
export async function resetPasswordAction(form: FormData): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  const token = String(form.get('token') ?? '')
  const path = `/admin/reset/${encodeURIComponent(token)}`
  const password = String(form.get('password') ?? '')
  if (password !== String(form.get('confirm') ?? '')) return to(path, 'error', 'The two passwords do not match.')
  const result = await completeReset(pool, token, password, String(form.get('code') ?? ''))
  if (!result.ok) return to(path, 'error', result.message)
  return to('/admin/login', 'msg', 'Password changed. Sign in with your new password and your authenticator code.')
}
