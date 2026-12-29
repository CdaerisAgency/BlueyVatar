import { Button } from '../../../components/Button'
import { listAccounts } from '../../../lib/admin/accounts'
import { ADMIN_ROLES } from '../../../lib/admin/config'
import { requireOwner } from '../../../lib/admin/guard'
import { listOpenInvites } from '../../../lib/admin/invites'
import { steppedUpRecently } from '../../../lib/admin/session'
import { AdminPage, StepUpPanel, fmt } from '../AdminBits'
import { InviteForm } from '../AdminForms'
import {
  createInviteAction,
  removeAdminAction,
  resetAuthenticatorAction,
  revokeInviteAction,
  setChildSafetyAction,
  setRoleAction,
} from './actions'

export default async function AdminsPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { admin, pool } = await requireOwner()
  const { msg } = await searchParams
  const [accounts, invites] = await Promise.all([listAccounts(pool), listOpenInvites(pool)])
  return (
    <AdminPage admin={admin} title="Admins" msg={msg}>
      {!steppedUpRecently(admin) && <StepUpPanel back="/admin/admins" />}
      <h2>Admin accounts</h2>
      <p>Owners manage admins, roles, and child-safety access. The last active owner cannot be removed or made an admin.</p>
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Role</th>
            <th>Child-safety access</th>
            <th>Authenticator</th>
            <th>Last sign-in</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => {
            const self = a.id === admin.id
            return (
              <tr key={a.id}>
                <td>{a.email}{self && ' (you)'}</td>
                <td>
                  <form action={setRoleAction}>
                    <input type="hidden" name="admin" value={a.id} />
                    <select name="role" defaultValue={a.role} aria-label={`Role for ${a.email}`}>
                      {ADMIN_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>{' '}
                    <Button type="submit">Save role</Button>
                  </form>
                </td>
                <td>
                  <form action={setChildSafetyAction}>
                    <input type="hidden" name="admin" value={a.id} />
                    <select name="on" defaultValue={a.childSafety ? 'yes' : 'no'} aria-label={`Child-safety access for ${a.email}`}>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>{' '}
                    <Button type="submit">Save</Button>
                  </form>
                </td>
                <td>{a.hasAuthenticator ? 'Set up' : 'Not set up yet'}</td>
                <td>{a.lastSignInAt ? fmt(a.lastSignInAt) : 'Never'}</td>
                <td>
                  {!self && a.hasAuthenticator && (
                    <form action={resetAuthenticatorAction}>
                      <input type="hidden" name="admin" value={a.id} />
                      <Button type="submit">Reset authenticator</Button>
                    </form>
                  )}
                  {!self && (
                    <form action={removeAdminAction}>
                      <input type="hidden" name="admin" value={a.id} />
                      <Button type="submit">Remove</Button>
                    </form>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <h2>Open invites</h2>
      {invites.length === 0 ? (
        <p>No open invites.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Email</th>
              <th>Role</th>
              <th>Expires</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {invites.map((i) => (
              <tr key={i.id}>
                <td>{i.email}</td>
                <td>{i.role}</td>
                <td>{fmt(i.expiresAt)}</td>
                <td>
                  <form action={revokeInviteAction}>
                    <input type="hidden" name="invite" value={i.id} />
                    <Button type="submit">Revoke</Button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Invite an admin</h2>
      <p>The invite link works once, for 24 hours. It is emailed to the person and shown here once, so you can share it if the email does not arrive.</p>
      <InviteForm action={createInviteAction} />
    </AdminPage>
  )
}
