import { notFound } from 'next/navigation'
import { Button } from '../../../components/Button'
import { PageMain } from '../../../components/Page'
import { getPool } from '../../../lib/pool'
import { requestResetAction } from './actions'

export default async function AdminForgotPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const pool = getPool()
  if (!pool) return notFound()
  const { msg } = await searchParams
  return (
    <PageMain narrow>
      <h1>Reset your admin password</h1>
      <p>Enter the email on your admin account. If an account uses it, we will send a link to choose a new password.</p>
      {msg && <p role="status">{msg}</p>}
      <form action={requestResetAction}>
        <label>Email <input name="email" type="email" autoComplete="username" required /></label>
        <Button type="submit" variant="primary">Send reset link</Button>
      </form>
      <p><a href="/admin/login">Back to sign-in</a></p>
    </PageMain>
  )
}
