import { Button } from '../../../components/Button'
import { PASSWORD_MIN } from '../../../lib/admin/config'
import { requireAdmin } from '../../../lib/admin/guard'
import { steppedUpRecently } from '../../../lib/admin/session'
import { AdminPage, StepUpPanel } from '../AdminBits'
import { RegenerateCodes } from '../AdminForms'
import { changePasswordAction, regenerateCodesAction } from './actions'

export default async function AdminProfilePage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { admin } = await requireAdmin()
  const { msg } = await searchParams
  return (
    <AdminPage admin={admin} title="Your account" msg={msg}>
      <p>Signed in as {admin.email}. Role: {admin.role}.</p>

      <h2>Change password</h2>
      <form action={changePasswordAction}>
        <label>Current password <input name="current" type="password" autoComplete="current-password" required /></label>
        <label>New password <input name="next" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required /></label>
        <label>Repeat new password <input name="confirm" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required /></label>
        <p>At least {PASSWORD_MIN} characters.</p>
        <Button type="submit">Change password</Button>
      </form>

      <h2>Recovery codes</h2>
      <p>Each recovery code works once, in place of an authenticator code. Making new codes ends the old ones.</p>
      {!steppedUpRecently(admin) && <StepUpPanel back="/admin/profile" />}
      <RegenerateCodes action={regenerateCodesAction} />
    </AdminPage>
  )
}
