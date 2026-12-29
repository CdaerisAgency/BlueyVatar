/** Admin accounts live in admin_accounts (migration 0053). This file holds the lifetimes, cookie names and roles. */

/** Admin sessions end 30 minutes after sign-in, whatever the activity. */
export const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000
export const ADMIN_COOKIE = 'bv_admin'
/** Holds the sign-in between the password step and the authenticator step. */
export const ADMIN_PENDING_COOKIE = 'bv_admin_pending'
export const ADMIN_PENDING_TTL_MS = 5 * 60 * 1000
/** A current code or recovery code confirms an admin for this long before a sensitive change. */
export const STEP_UP_MS = 5 * 60 * 1000
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000
export const RESET_TTL_MS = 60 * 60 * 1000

export const ADMIN_ROLES = ['owner', 'admin'] as const
export type AdminRole = (typeof ADMIN_ROLES)[number]

export const PASSWORD_MIN = 12
export const PASSWORD_MAX = 128

/** The actor written to audit rows and reviewer preferences for an admin account. */
export function adminActor(id: number): string {
  return `admin:${id}`
}
