import { notFound, redirect } from 'next/navigation'
import { Button } from '../../../../components/Button'
import { PageMain } from '../../../../components/Page'
import { getPool } from '../../../../lib/pool'
import { pendingToken } from '../../../../lib/admin/guard'
import { readPendingSignIn } from '../../../../lib/admin/session'
import { cancelSignInAction, codeStepAction } from '../actions'

export default async function AdminCodePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const pool = getPool()
  if (!pool) return notFound()
  const pending = await readPendingSignIn(pool, await pendingToken())
  if (!pending) return redirect('/admin/login')
  if (pending.candidateEnc) return redirect('/admin/login/enroll')
  const { error } = await searchParams
  return (
    <PageMain narrow>
      <h1>Authenticator code</h1>
      <p>Enter the six-digit code from your authenticator app. You can also enter one of your recovery codes.</p>
      {error && <p role="alert">{error}</p>}
      <form action={codeStepAction}>
        <label>Code <input name="code" autoComplete="one-time-code" inputMode="text" required /></label>
        <Button type="submit" variant="primary">Sign in</Button>
      </form>
      <form action={cancelSignInAction}><Button type="submit">Start over</Button></form>
    </PageMain>
  )
}
