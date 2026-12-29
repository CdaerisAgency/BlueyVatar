import { notFound } from 'next/navigation'
import { Button } from '../../../../components/Button'
import { PageMain } from '../../../../components/Page'
import { getPool } from '../../../../lib/pool'
import { PASSWORD_MIN } from '../../../../lib/admin/config'
import { loadReset } from '../../../../lib/admin/resets'
import { resetPasswordAction } from './actions'

export const metadata = { title: 'Set a new admin password' }

export default async function AdminResetPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const pool = getPool()
  if (!pool) return notFound()
  const { token } = await params
  const reset = await loadReset(pool, token)
  if (!reset) {
    return (
      <PageMain narrow>
        <h1>This reset link no longer works</h1>
        <p>Request a new link on <a href="/admin/forgot">the reset page</a>.</p>
      </PageMain>
    )
  }
  const { error } = await searchParams
  return (
    <PageMain narrow>
      <h1>Choose a new password</h1>
      <p>Set a new password for {reset.email}. To finish, enter your current authenticator code or a recovery code.</p>
      {error && <p role="alert">{error}</p>}
      <form action={resetPasswordAction}>
        <input type="hidden" name="token" value={token} />
        <label>New password <input name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required /></label>
        <label>Repeat new password <input name="confirm" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required /></label>
        <p>At least {PASSWORD_MIN} characters.</p>
        <label>Authenticator code or recovery code <input name="code" autoComplete="one-time-code" required /></label>
        <Button type="submit" variant="primary">Save new password</Button>
      </form>
    </PageMain>
  )
}
