import type { RuntimeLock } from '@atproto/oauth-client-node'
import type pg from 'pg'
import { getLockPool } from './pool'

const g = globalThis as { __bvOauthLocks?: Map<string, Promise<unknown>> }

/**
 * How long to wait for another holder of the same lock, in milliseconds. A holder only keeps the lock for the
 * session read or one refresh round trip to the token endpoint, normally well under a second, so 5 s covers a slow
 * refresh. The client's own refresh timeout is 30 s, but a person must not stare at a page that long (issue #420).
 * Running without the lock is not an option: the client then refreshes with a token another caller just used, gets
 * invalid_grant, and deletes the stored session. A waiter that gives up throws instead, and the session stays intact.
 */
export const LOCK_WAIT_MS = 5000

/** The lock could not be had (pool busy or holder stuck). The session is fine, and fn was not run. */
export class OAuthLockUnavailableError extends Error {
  constructor(reason: 'connect' | 'lock', cause: unknown) {
    super(`OAuth lock unavailable (${reason})`, { cause })
  }
}

/** In-process fallback for local dev with no DATABASE_URL: one promise chain per name. */
function inProcess<T>(name: string, fn: () => T | PromiseLike<T>): Promise<T> {
  const chains = (g.__bvOauthLocks ??= new Map())
  const prev = chains.get(name) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  chains.set(name, tail)
  void tail.then(() => {
    if (chains.get(name) === tail) chains.delete(name)
  })
  return run
}

type Held = { client: pg.PoolClient; broken: () => boolean; detach: () => void }

/**
 * Opens a transaction on a client from the dedicated lock pool and takes a transaction level advisory lock in it.
 * The lock lives and dies with that transaction, which a pooler (PgBouncer in transaction mode, Neon `-pooler`) keeps
 * on one backend, so the lock cannot be left behind on a different backend than the one that took it. `SET LOCAL`
 * scopes lock_timeout to the same transaction. Throws OAuthLockUnavailableError.
 */
async function acquire(pool: pg.Pool, key: string): Promise<Held> {
  let client: pg.PoolClient
  try {
    client = await pool.connect()
  } catch (err) {
    throw new OAuthLockUnavailableError('connect', err)
  }
  // The pool drops its own error listener while a client is checked out. Without one, a dropped connection would
  // crash the process.
  let failed = false
  const onError = (): void => {
    failed = true
  }
  client.on('error', onError)
  const held: Held = { client, broken: () => failed, detach: () => client.removeListener('error', onError) }
  try {
    await client.query('BEGIN')
    await client.query(`SET LOCAL lock_timeout = '${LOCK_WAIT_MS}ms'`)
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key])
    return held
  } catch (err) {
    held.detach()
    client.release(true)
    throw new OAuthLockUnavailableError('lock', err)
  }
}

/** Ends the transaction, which frees the lock. A client that fails to end it is destroyed, which also frees it. */
async function release(held: Held): Promise<void> {
  const { client } = held
  let destroy = held.broken()
  if (!destroy) {
    try {
      await client.query('COMMIT')
    } catch {
      destroy = true
    }
  }
  held.detach()
  client.release(destroy)
}

/**
 * Lock for the OAuth client, passed as `requestLock`. The client takes it around every session read (restore and
 * each authenticated request) and around token refresh, with the library's name `@atproto-oauth-client-<did>`.
 * Refresh tokens are single use, so two machines refreshing one account at once can revoke the stored session.
 *
 * With a database the lock is a Postgres transaction level advisory lock named `oauth-lock:<library name>`, shared by every machine.
 * It is taken on a dedicated small pool (OAUTH_LOCK_POOL_MAX), so a holder never uses a connection the session
 * store needs. If the lock cannot be had in time, this throws OAuthLockUnavailableError and does not run `fn`.
 * Without a database the lock serializes within this process.
 */
export const oauthRequestLock: RuntimeLock = async <T>(name: string, fn: () => T | PromiseLike<T>): Promise<T> => {
  const pool = getLockPool()
  if (!pool) return inProcess(name, fn)
  const key = `oauth-lock:${name}`
  const held = await acquire(pool, key)
  try {
    return await fn()
  } finally {
    await release(held)
  }
}
