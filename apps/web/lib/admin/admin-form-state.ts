// Client-safe: no imports from node: or @blueyvatar/core, so 'use client' admin forms can bundle it.
import type { FormState } from '../form-state'

/** An authenticator code step. `codes` is set once, after the new recovery codes are issued. */
export type CodeStepState = FormState<unknown, 'code'> & { codes?: string[] }

/** The owner's invite form. `link` is the sign-up link, shown once to the owner who created the invite. */
export type InviteFormState = FormState<{ email: string; role: string }, 'email' | 'role'> & { link?: string; mailed?: boolean }

/** The owner's authenticator reset. `link` is the setup link, shown once to the owner who reset the authenticator. */
export type ResetLinkState = FormState<unknown> & { link?: string; mailed?: boolean }
