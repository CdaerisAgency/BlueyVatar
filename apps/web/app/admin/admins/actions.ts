'use server'

import type { AdminSession } from '../../../lib/admin/session'
import { PUBLIC_URL } from '../../../lib/oauth'
import { ADMIN_ROLES, type AdminRole } from '../../../lib/admin/config'
import type { InviteFormState, ResetLinkState } from '../../../lib/admin/admin-form-state'
import { STEP_UP_NEEDED, to } from '../../../lib/admin/form-helpers'
import { removeAdmin, setChildSafety, setRole } from '../../../lib/admin/accounts'
import { createInvite, resetAuthenticator, revokeInvite } from '../../../lib/admin/invites'
import { sendAdminMail } from '../../../lib/admin/mail'
import { requireOwner } from '../../../lib/admin/guard'
import { steppedUpRecently } from '../../../lib/admin/session'

const ADMINS = '/admin/admins'

function isRole(v: string): v is AdminRole {
  return (ADMIN_ROLES as readonly string[]).includes(v)
}

/** Sends the owner back to the form with a prompt when the step-up has expired. */
function requireStepUp(admin: AdminSession): void {
  if (!steppedUpRecently(admin)) to(ADMINS, 'msg', STEP_UP_NEEDED)
}

const targetId = (form: FormData): number | null => {
  const id = Number(form.get('admin'))
  return Number.isSafeInteger(id) ? id : null
}

/** Creates an invite and emails the link. The link is returned once so the owner can share it if the email fails. */
export async function createInviteAction(_prev: InviteFormState, form: FormData): Promise<InviteFormState> {
  const { admin, pool } = await requireOwner()
  const email = String(form.get('email') ?? '')
  const role = String(form.get('role') ?? '')
  const values = { email, role }
  if (!steppedUpRecently(admin)) return { values, formError: STEP_UP_NEEDED }
  if (!isRole(role)) return { values, errors: { role: 'Choose a role.' } }
  const result = await createInvite(pool, admin.id, email, role)
  if (!result.ok) return { values, errors: { email: result.message } }
  const link = `${PUBLIC_URL}/admin/invite/${encodeURIComponent(result.value.token)}`
  const mailed = await sendAdminMail(
    result.value.email,
    'Set up your BlueyVatar admin account',
    `You have been invited to the BlueyVatar admin portal as ${role === 'owner' ? 'an owner' : 'an admin'}.\n\nOpen this link within 24 hours to choose a password and set up your authenticator app:\n\n${link}\n\nIf you were not expecting this invite, ignore this email.`,
  )
  return { link, mailed }
}

export async function revokeInviteAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireOwner()
  requireStepUp(admin)
  const id = Number(form.get('invite'))
  if (!Number.isSafeInteger(id)) return to(ADMINS, 'msg', 'Unknown invite.')
  const result = await revokeInvite(pool, admin.id, id)
  return to(ADMINS, 'msg', result.ok ? 'Invite revoked.' : result.message)
}

export async function setRoleAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireOwner()
  requireStepUp(admin)
  const id = targetId(form)
  const role = String(form.get('role') ?? '')
  if (id === null || !isRole(role)) return to(ADMINS, 'msg', 'Unknown admin or role.')
  const result = await setRole(pool, admin.id, id, role)
  return to(ADMINS, 'msg', result.ok ? 'Role changed.' : result.message)
}

export async function setChildSafetyAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireOwner()
  requireStepUp(admin)
  const id = targetId(form)
  if (id === null) return to(ADMINS, 'msg', 'Unknown admin.')
  const result = await setChildSafety(pool, admin.id, id, form.get('on') === 'yes')
  return to(ADMINS, 'msg', result.ok ? 'Child-safety access saved.' : result.message)
}

/**
 * Clears an admin's authenticator and recovery codes, ends their sessions, and returns a setup link. The admin cannot
 * sign in until they use that link. The link is also emailed to them.
 */
export async function resetAuthenticatorAction(_prev: ResetLinkState, form: FormData): Promise<ResetLinkState> {
  const { admin, pool } = await requireOwner()
  if (!steppedUpRecently(admin)) return { formError: STEP_UP_NEEDED }
  const id = targetId(form)
  if (id === null) return { formError: 'Unknown admin.' }
  const result = await resetAuthenticator(pool, admin.id, id)
  if (!result.ok) return { formError: result.message }
  const link = `${PUBLIC_URL}/admin/invite/${encodeURIComponent(result.value.token)}`
  const mailed = await sendAdminMail(
    result.value.email,
    'Set up your BlueyVatar admin authenticator again',
    `An owner reset your BlueyVatar admin authenticator. Your old authenticator app and recovery codes no longer work, and your sessions have ended.\n\nOpen this link within 24 hours to choose a password and set up a new authenticator app:\n\n${link}\n\nIf you did not expect this, contact an owner.`,
  )
  return { link, mailed }
}

export async function removeAdminAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireOwner()
  requireStepUp(admin)
  const id = targetId(form)
  if (id === null) return to(ADMINS, 'msg', 'Unknown admin.')
  const result = await removeAdmin(pool, admin.id, id)
  return to(ADMINS, 'msg', result.ok ? 'Admin removed.' : result.message)
}
