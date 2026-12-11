import { pdsHost } from './pds'
import { pdsUrl, repoSession } from './repo'

/** The plain term for a PDS. It names no brand, because the account can be hosted anywhere on atproto (issue #246). */
export const HOME_SERVER_TERM = "your Bluesky account's home server"

/** The phrase with the real host name when known: "your Bluesky account's home server (example.host.example)". */
export function homeServerPhrase(host: string | null): string {
  return host ? `${HOME_SERVER_TERM} (${host})` : HOME_SERVER_TERM
}

/** Host name of the signed-in user's own server, or null if it cannot be resolved. */
export async function homeServerHost(did: string): Promise<string | null> {
  try {
    return pdsHost(await pdsUrl(await repoSession(did)))
  } catch { // The host only names the server in a message; without it the message still says "your home server".
    return null
  }
}

const NETWORK_CODES: Record<string, true> = { ECONNREFUSED: true, ECONNRESET: true, ENOTFOUND: true, EAI_AGAIN: true, ETIMEDOUT: true, UND_ERR_CONNECT_TIMEOUT: true, UND_ERR_HEADERS_TIMEOUT: true, UND_ERR_SOCKET: true }
const AUTH_CLASSES: Record<string, true> = { TokenRefreshError: true, TokenInvalidError: true, TokenRevokedError: true }

/** One error, not its cause: unreachable or timed-out server, expired or revoked sign-in, or a rate limit. atproto errors set no `name`, so the class name is read. */
function isExpectedOne(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const cls = err.constructor.name
  const name = 'name' in err && typeof err.name === 'string' ? err.name : ''
  const code = 'code' in err && typeof err.code === 'string' ? err.code : ''
  const status = 'status' in err ? err.status : undefined
  const error = 'error' in err ? err.error : undefined
  if (AUTH_CLASSES[cls] === true || (cls === 'OAuthResponseError' && error === 'invalid_grant')) return true
  if (status === 429 || error === 'RateLimitExceeded') return true
  if (name === 'AbortError' || name === 'TimeoutError') return true
  if (NETWORK_CODES[code] === true) return true
  return err instanceof TypeError && err.message === 'fetch failed'
}

/**
 * True for the failures a push to the home server is expected to meet: the server is unreachable or times out, the
 * sign-in expired or was revoked, or the server is rate limiting. Anything else is a bug or an outage on our side.
 * Checks the error and its cause, since fetch wraps the socket error as the cause of `TypeError: fetch failed`.
 */
export function isExpectedHomeServerError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const cause = 'cause' in err ? err.cause : undefined
  return isExpectedOne(err) || isExpectedOne(cause)
}
