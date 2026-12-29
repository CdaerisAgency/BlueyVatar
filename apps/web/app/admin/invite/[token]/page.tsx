import { notFound } from 'next/navigation'
import { qrSvg } from '@blueyvatar/core'
import { Button } from '../../../../components/Button'
import { PageMain } from '../../../../components/Page'
import { getPool } from '../../../../lib/pool'
import { AuthenticatorSetup } from '../../AdminForms'
import { PASSWORD_MIN } from '../../../../lib/admin/config'
import { inviteOtpauth, loadInvite } from '../../../../lib/admin/invites'
import { acceptInviteAction, setInviteePasswordAction } from './actions'

export const metadata = { title: 'Admin account setup' }

export default async function AdminInvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const pool = getPool()
  if (!pool) return notFound()
  const { token } = await params
  const invite = await loadInvite(pool, token)
  if (!invite) {
    return (
      <PageMain narrow>
        <h1>This link no longer works</h1>
        <p>Ask an owner for a new invite or setup link.</p>
      </PageMain>
    )
  }
  const { error } = await searchParams
  const heading = invite.setup ? 'Set up your admin sign-in again' : 'Set up your admin account'
  const why = invite.setup
    ? 'An owner reset your authenticator, so your old one no longer works.'
    : `This invite is for ${invite.email}.`
  if (!invite.hasPassword) {
    return (
      <PageMain narrow>
        <h1>{heading}</h1>
        <p>{why} Choose a password first. The next step sets up your authenticator app.</p>
        {error && <p role="alert">{error}</p>}
        <form action={setInviteePasswordAction}>
          <input type="hidden" name="token" value={token} />
          <label>Password <input name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required /></label>
          <label>Repeat password <input name="confirm" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required /></label>
          <p>At least {PASSWORD_MIN} characters.</p>
          <Button type="submit" variant="primary">Continue</Button>
        </form>
      </PageMain>
    )
  }
  if (!invite.secret) return notFound()
  return (
    <PageMain narrow>
      <h1>Set up your authenticator</h1>
      <p>Scan this code with your authenticator app. Then enter the six-digit code the app shows. You will get ten recovery codes after that. Each one works once.</p>
      <AuthenticatorSetup svg={qrSvg(inviteOtpauth(invite.email, invite.secret), 256)} secret={invite.secret} action={acceptInviteAction.bind(null, token)} next="/admin/login" />
    </PageMain>
  )
}
