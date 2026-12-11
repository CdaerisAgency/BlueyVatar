import type { RuntimeLock } from '@atproto/oauth-client-node'
import type pg from 'pg'
import { log } from './obs'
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

/**
 * A connect, lock wait or hold longer than this is logged as `oauth lock slow` (issue #420), so a slow page shows up in
 * the Fly logs even when the lock is had in the end. Normal values are a few milliseconds.
 */
export const LOCK_SLOW_MS = 1000

/** The Postgres error code (for example 55P03 for a lock timeout) or the error class. Never the message. */
function errorFacts(err: unknown): { errorName: string; code?: string } {
  const name = typeof err === 'object' && err !== null ? (err.constructor?.name ?? 'object') : typeof err
  const code = (err as { code?: unknown } | null)?.code
  return { errorName: name, ...(typeof code === 'string' && code.length <= 16 ? { code } : {}) }
}

/** The lock could not be had (pool busy or holder stuck). The session is fine, and fn was not run. */
export class OAuthLockUnavailableError extends Error {
  constructor(reason: 'connect' | 'lock', cause: unknown) {
    super(`OAuth lock unavailable (${reason})`, { cause })
  }
}

/** In-process fallback when DATABASE_URL is unset (tests; local dev needs DATABASE_URL): one promise chain per name. */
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

/** Per lock name in this process: the caller holding the turn is the only one that waits on the database. */
const turns = new Map<string, { waiting: { wake: () => void }[] }>()

/** Hands the turn for `name` to the next waiter, or frees it. */
function passTurn(name: string): void {
  const queue = turns.get(name)!
  const next = queue.waiting.shift()
  if (next) next.wake()
  else turns.delete(name)
}

/**
 * Takes this process's turn for `name` before the database is touched, so at most one waiter per name holds a
 * lock-pool connection. A caller still queued at `deadline` throws OAuthLockUnavailableError and holds no connection.
 * Resolves to the function that passes the turn on.
 */
function takeTurn(name: string, deadline: number): Promise<() => void> {
  const queue = turns.get(name)
  if (!queue) {
    turns.set(name, { waiting: [] })
    return Promise.resolve(() => passTurn(name))
  }
  // tsconfig targets ES2023, whose lib has no Promise.withResolvers.
  let resolve!: (pass: () => void) => void
  let reject!: (err: Error) => void
  const promise = new Promise<() => void>((res, rej) => { resolve = res; reject = rej })
  const waiter = {
    wake: () => {
      clearTimeout(timer)
      resolve(() => passTurn(name))
    },
  }
  const timer = setTimeout(() => {
    queue.waiting.splice(queue.waiting.indexOf(waiter), 1)
    log.warn('oauth lock wait failed', { reason: 'lock', waitedMs: LOCK_WAIT_MS })
    reject(new OAuthLockUnavailableError('lock', new Error('no turn in time')))
  }, Math.max(0, deadline - Date.now()))
  queue.waiting.push(waiter)
  return promise
}

type Held = { client: pg.PoolClient; broken: () => boolean; detach: () => void; heldAt: number }

/**
 * Opens a transaction on a client from the dedicated lock pool and takes a transaction level advisory lock in it.
 * The lock lives and dies with that transaction, which a pooler (PgBouncer in transaction mode, Neon `-pooler`) keeps
 * on one backend, so the lock cannot be left behind on a different backend than the one that took it. `SET LOCAL`
 * scopes lock_timeout to the same transaction. Throws OAuthLockUnavailableError.
 */
async function acquire(pool: pg.Pool, key: string, waitStart: number): Promise<Held> {
  const start = Date.now()
  let client: pg.PoolClient
  try {
    client = await pool.connect()
  } catch (err) {
    // The key is left out of every log line here: it holds the DID. repo.ts logs the DID with its own warning.
    log.warn('oauth lock wait failed', { reason: 'connect', waitedMs: Date.now() - start, ...errorFacts(err) })
    throw new OAuthLockUnavailableError('connect', err)
  }
  const connectMs = Date.now() - start
  // The pool drops its own error listener while a client is checked out. Without one, a dropped connection would
  // crash the process.
  let failed = false
  const onError = (): void => {
    failed = true
  }
  client.on('error', onError)
  const held: Held = { client, broken: () => failed, detach: () => client.removeListener('error', onError), heldAt: 0 }
  try {
    await client.query('BEGIN')
    await client.query(`SET LOCAL lock_timeout = '${Math.max(1, waitStart + LOCK_WAIT_MS - Date.now())}ms'`)
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key])
  } catch (err) {
    held.detach()
    client.release(true)
    log.warn('oauth lock wait failed', { reason: 'lock', connectMs, waitedMs: Date.now() - waitStart, ...errorFacts(err) })
    throw new OAuthLockUnavailableError('lock', err)
  }
  held.heldAt = Date.now()
  const lockMs = held.heldAt - waitStart
  if (connectMs >= LOCK_SLOW_MS || lockMs >= LOCK_SLOW_MS) log.warn('oauth lock slow', { phase: 'wait', connectMs, lockMs })
  return held
}

/** Ends the transaction, which frees the lock. A client that fails to end it is destroyed, which also frees it. */
async function release(held: Held): Promise<void> {
  const { client } = held
  let destroy = held.broken()
  if (!destroy) {
    try {
      await client.query('COMMIT')
    } catch (err) {
      destroy = true
      log.warn('oauth lock end failed', { reason: 'commit', ...errorFacts(err) })
    }
  }
  held.detach()
  client.release(destroy)
  const heldMs = Date.now() - held.heldAt
  if (heldMs >= LOCK_SLOW_MS) log.warn('oauth lock slow', { phase: 'hold', heldMs, destroyed: destroy })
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
  const waitStart = Date.now()
  const deadline = waitStart + LOCK_WAIT_MS
  const pass = await takeTurn(name, deadline)
  try {
    const held = await acquire(pool, `oauth-lock:${name}`, waitStart)
    try {
      return await fn()
    } finally {
      await release(held)
    }
  } finally {
    pass()
  }
}
