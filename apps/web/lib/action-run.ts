import { redirect } from 'next/navigation'
import { signedInDid } from './auth'
import { limited } from './rate-guard'
import { reportError } from './obs'
import { RepoError } from './repo'
import type { Result } from './effects/flow'

type Buckets = Parameters<typeof limited>[0]

/**
 * Builds the `run` helper of a server-action file whose actions end in a redirect to `path` with `?error=` or `?done=`.
 * The session check stays here, so every action built on it still sends signed-out visitors to /login.
 * `suffix` is appended to the redirect query; `limit` names rate buckets to check before `go` runs.
 */
export function actionRunner(path: string, errorLabel: string) {
  return async function run(go: (did: string) => Promise<Result>, opts: { limit?: Buckets; suffix?: string } = {}): Promise<never> {
    const back = makeBack<'error' | 'done'>(path, opts.suffix)
    const did = await signedInDid()
    if (opts.limit) {
      const wait = await limited(opts.limit, did)
      if (wait) return back('error', wait)
    }
    let r: Result
    try {
      r = await go(did)
    } catch (err) {
      reportError(errorLabel, err)
      return back('error', failureMessage(err))
    }
    return r.ok ? back('done', r.message) : back('error', r.error)
  }
}

/** Redirect helper for one page's actions: `back(key, value)` goes to `path?key=value`, then `suffix` (such as a `#section` anchor). */
export function makeBack<K extends string>(path: string, suffix = '') {
  return (key: K, value: string): never => redirect(`${path}?${key}=${encodeURIComponent(value)}${suffix}`)
}

/** The message an action shows for a failure. Only a RepoError's message is safe to show, so anything else gets a generic line. */
export function failureMessage(err: unknown): string {
  return err instanceof RepoError ? err.message : 'Something went wrong. Try again.'
}

/** Logs a failed action under `label`, then sends the message back as `key` through `back`. */
export function failureTo<K extends string>(label: string, back: (key: K, value: string) => never, key: K): (err: unknown) => never {
  return (err) => {
    reportError(label, err)
    return back(key, failureMessage(err))
  }
}
