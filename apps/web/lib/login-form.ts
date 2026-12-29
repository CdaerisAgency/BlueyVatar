import type { FormState } from './form-state'
import { HANDLE_ERROR, normalizeHandle } from './login-handle'

type LoginValues = { handle: string; next: string }
/** `notFound`: no account uses the typed handle, so the page offers to create one. */
export type LoginState = FormState<LoginValues, 'handle'> & { notFound?: boolean }

export const HANDLE_NOT_FOUND = 'No account uses that handle. Check the spelling, or create a new handle below.'

export type LoginDeps = {
  /** Lockout or rate limit message, or null. */
  blocked: () => Promise<string | null>
  parse: (handle: string) => { kind: string; value: string } | null
  failed: () => Promise<void>
  remember: () => Promise<void>
  /** Starts sign-in. Returns the URL to send the browser to. `notFound`: the handle leads to no account. */
  start: (id: string) => Promise<{ ok: true; url: string } | { ok: false; notFound?: boolean }>
}

/** Validates, then starts sign-in. A failure returns the typed handle so the box keeps it. A success returns `redirectTo`. */
export async function runLogin(form: FormData, next: string, deps: LoginDeps): Promise<LoginState & { redirectTo?: string }> {
  const values: LoginValues = { handle: String(form.get('handle') ?? ''), next }
  const handle = normalizeHandle(values.handle)
  if (!handle) return { values, errors: { handle: HANDLE_ERROR } }
  const wait = await deps.blocked()
  if (wait) return { values, formError: wait }
  const id = deps.parse(handle)
  if (!id || id.kind === 'hash') {
    await deps.failed()
    return { values, errors: { handle: 'Enter a valid handle such as alice.bsky.social.' } }
  }
  await deps.remember()
  const r = await deps.start(id.value)
  if (!r.ok) {
    await deps.failed()
    if (r.notFound) return { values, errors: { handle: HANDLE_NOT_FOUND }, notFound: true }
    return { values, formError: 'Could not start sign-in. Check the handle and try again.' }
  }
  return { redirectTo: r.url }
}

export type CreateHandleState = { formError?: string }

export type CreateHandleDeps = Pick<LoginDeps, 'blocked' | 'remember'> & {
  /** Starts account creation on the hosting server. Returns the URL to send the browser to. */
  start: () => Promise<{ ok: true; url: string } | { ok: false }>
}

/** Starts account creation, which ends signed in to blueyvatar. Same rate limits as sign-in. */
export async function runCreateHandle(deps: CreateHandleDeps): Promise<CreateHandleState & { redirectTo?: string }> {
  const wait = await deps.blocked()
  if (wait) return { formError: wait }
  await deps.remember()
  const r = await deps.start()
  if (!r.ok) return { formError: 'Could not reach bsky.social to create a handle. Try again in a moment.' }
  return { redirectTo: r.url }
}

