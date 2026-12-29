'use server'

import { notFound } from 'next/navigation'
import { getPool } from '../../../lib/pool'
import { normalizeEmail } from '../../../lib/admin/accounts'
import { to } from '../../../lib/admin/form-helpers'
import { sendAdminMail } from '../../../lib/admin/mail'
import { startReset } from '../../../lib/admin/resets'
import { PUBLIC_URL } from '../../../lib/oauth'
import { limited } from '../../../lib/rate-guard'

const SENT = 'If an admin account uses that email, a reset link is on its way. The link works once and expires in one hour.'

/** Always gives the same answer, so the form cannot show which emails have accounts. */
export async function requestResetAction(form: FormData): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  const email = normalizeEmail(String(form.get('email') ?? '')) ?? ''
  const wait = await limited(['adminReset.account', 'adminReset.ip'], email)
  if (wait) return to('/admin/forgot', 'msg', wait)
  const token = await startReset(pool, email)
  if (token) {
    await sendAdminMail(email, 'Reset your BlueyVatar admin password', `Open this link to choose a new password:\n\n${PUBLIC_URL}/admin/reset/${token}\n\nThe link works once and expires in one hour. If you did not ask for it, ignore this email. You will still need your authenticator app or a recovery code to sign in.`)
  }
  return to('/admin/forgot', 'msg', SENT)
}
