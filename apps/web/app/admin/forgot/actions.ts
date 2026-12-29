'use server'

import { notFound } from 'next/navigation'
import { getPool } from '../../../lib/pool'
import { normalizeEmail } from '../../../lib/admin/accounts'
import { to } from '../../../lib/admin/form-helpers'
import { sendAdminMail } from '../../../lib/admin/mail'
import { startReset } from '../../../lib/admin/resets'
import { PUBLIC_URL } from '../../../lib/oauth'
import { limited } from '../../../lib/rate-guard'

const SENT = 'If an admin account uses that email, a reset link is on its way. The link works once and expires in one hour. Finishing the reset also needs your current authenticator code or a recovery code. If you have no authenticator set up, ask an owner for a setup link.'

/**
 * Always gives the same answer, so the form cannot show which emails have accounts. The email is sent without being
 * awaited, so the response takes the same time whether or not a link was created.
 */
export async function requestResetAction(form: FormData): Promise<void> {
  const pool = getPool()
  if (!pool) return notFound()
  const email = normalizeEmail(String(form.get('email') ?? '')) ?? ''
  const wait = await limited(['adminReset.account', 'adminReset.ip'], email)
  if (wait) return to('/admin/forgot', 'msg', wait)
  const token = await startReset(pool, email)
  if (token) {
    void sendAdminMail(email, 'Reset your BlueyVatar admin password', `Open this link to choose a new password:\n\n${PUBLIC_URL}/admin/reset/${token}\n\nThe link works once and expires in one hour. To finish, you will need your current authenticator code or a recovery code. If you did not ask for it, ignore this email.`)
  }
  return to('/admin/forgot', 'msg', SENT)
}
