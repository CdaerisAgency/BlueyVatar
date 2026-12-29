import { notFound, redirect } from 'next/navigation'
import { qrSvg } from '@blueyvatar/core'
import { Button } from '../../../../components/Button'
import { PageMain } from '../../../../components/Page'
import { getPool } from '../../../../lib/pool'
import { activeById } from '../../../../lib/admin/accounts'
import { AuthenticatorSetup } from '../../AdminForms'
import { pendingToken } from '../../../../lib/admin/guard'
import { inviteOtpauth } from '../../../../lib/admin/invites'
import { authenticatorSecret } from '../../../../lib/admin/second-factor'
import { readPendingSignIn } from '../../../../lib/admin/session'
import { cancelSignInAction, enrollStepAction } from '../actions'

export default async function AdminEnrollPage() {
  const pool = getPool()
  if (!pool) return notFound()
  const pending = await readPendingSignIn(pool, await pendingToken())
  if (!pending) return redirect('/admin/login')
  if (!pending.candidateEnc) return redirect('/admin/login/code')
  const admin = await activeById(pool, pending.adminId)
  const secret = authenticatorSecret(pending.candidateEnc)
  if (!admin || !secret) return redirect('/admin/login')
  const otpauth = inviteOtpauth(admin.email, secret)
  return (
    <PageMain narrow>
      <h1>Set up your authenticator</h1>
      <p>Scan this code with your authenticator app. Then enter the six-digit code the app shows. After that you will get ten recovery codes. Each one works once.</p>
      <AuthenticatorSetup svg={qrSvg(otpauth, 256)} secret={secret} action={enrollStepAction} next="/admin" />
      <form action={cancelSignInAction}><Button type="submit">Start over</Button></form>
    </PageMain>
  )
}
