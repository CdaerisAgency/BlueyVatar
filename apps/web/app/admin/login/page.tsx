import { notFound, redirect } from 'next/navigation'
import { Button } from '../../../components/Button'
import { PageMain } from '../../../components/Page'
import { getPool } from '../../../lib/pool'
import { adminToken } from '../../../lib/admin/guard'
import { readAdminSession } from '../../../lib/admin/session'
import { passwordStepAction } from './actions'

export const metadata = { title: 'Admin sign-in' }

export default async function AdminLoginPage({ searchParams }: { searchParams: Promise<{ error?: string; msg?: string }> }) {
  const pool = getPool()
  if (!pool) return notFound()
  if (await readAdminSession(pool, await adminToken())) return redirect('/admin')
  const { error, msg } = await searchParams
  return (
    <PageMain narrow>
      <h1>Admin sign-in</h1>
      <p>Enter your email and password. Next, enter the six-digit code from your authenticator app.</p>
      {msg && <p role="status">{msg}</p>}
      {error && <p role="alert">{error}</p>}
      <form action={passwordStepAction}>
        <label>Email <input name="email" type="email" autoComplete="username" required /></label>
        <label>Password <input name="password" type="password" autoComplete="current-password" required /></label>
        <Button type="submit" variant="primary">Continue</Button>
      </form>
      <p><a href="/admin/forgot">Forgot your password?</a></p>
    </PageMain>
  )
}
