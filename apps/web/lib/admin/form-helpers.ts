import { redirect } from 'next/navigation'
import { failed, limited, lockedOut } from '../rate-guard'

/** Sends the browser back to `path` with a one-line message in the query string. */
export const to = (path: string, key: string, value: string): never => redirect(`${path}?${key}=${encodeURIComponent(value)}`)

/** A return path inside the admin portal. Anything else falls back to the admin home. */
export function safeBack(raw: FormDataEntryValue | null, fallback = '/admin'): string {
  const v = typeof raw === 'string' ? raw : ''
  return /^\/admin(\/|$)/.test(v) ? v : fallback
}

export const STEP_UP_NEEDED = 'Confirm with a current code first. Sensitive changes need a code from the last 5 minutes.'

/** Lockout and rate checks before a password, code, or step-up attempt. Returns the message to show, or null. */
export async function signInLocked(subject: string): Promise<string | null> {
  return (await lockedOut('adminFail.account', subject)) ?? (await lockedOut('adminFail.ip')) ?? (await limited(['adminLogin.account', 'adminLogin.ip'], subject))
}

/** Counts a wrong password or code against the account and the network. */
export async function countSignInFailure(subject: string): Promise<void> {
  await failed('adminFail.account', subject)
  await failed('adminFail.ip')
}
