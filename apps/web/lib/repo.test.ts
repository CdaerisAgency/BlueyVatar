import { beforeEach, describe, expect, it, vi } from 'vitest'

// React's cache() is request scoped inside Next. Here one Map stands in for the request, cleared per test.
const requestMemo = new Map<unknown, unknown>()
vi.mock('react', () => ({
  cache: (fn: () => unknown) => () => {
    if (!requestMemo.has(fn)) requestMemo.set(fn, fn())
    return requestMemo.get(fn)
  },
}))
const restore = vi.fn()
vi.mock('./auth', () => ({ oauthClient: async () => ({ restore }) }))
const warn = vi.fn()
const reportError = vi.fn()
vi.mock('./obs', () => ({ log: { warn: (...a: unknown[]) => warn(...a), info: vi.fn(), error: vi.fn() }, reportError: (...a: unknown[]) => reportError(...a) }))

import { COPY } from './copy'
import { OAuthLockUnavailableError } from './oauth-lock'
import { RepoError, SessionExpiredError, listImages, readFailureMessage, repoSession, xrpc } from './repo'

describe('readFailureMessage', () => {
  beforeEach(() => reportError.mockReset())

  it('shows a RepoError as is and does not report it', () => {
    expect(readFailureMessage(new RepoError('Your home server did not answer.'))).toBe('Your home server did not answer.')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports an unexpected error and shows the generic message', () => {
    const err = new TypeError('boom')
    expect(readFailureMessage(err)).toBe('Could not read your repository.')
    expect(reportError).toHaveBeenCalledWith('repository read failed', err)
  })
})

describe('repoSession', () => {
  beforeEach(() => {
    restore.mockReset()
    warn.mockReset()
    requestMemo.clear()
  })

  it('throws SessionExpiredError when restore rejects', async () => {
    restore.mockRejectedValue(new Error('gone'))
    const err = await repoSession('did:plc:x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SessionExpiredError)
    expect(err).toBeInstanceOf(RepoError)
    expect((err as Error).message).toBe(COPY.session.expired)
  })

  it('logs the restore cause and keeps tokens out', async () => {
    restore.mockRejectedValue(new Error('refresh failed token=abc'))
    await repoSession('did:plc:x').catch(() => {})
    expect(warn).toHaveBeenCalledTimes(1)
    const [msg, ctx] = warn.mock.calls[0] as [string, Record<string, unknown>]
    expect(msg).toBe('oauth restore failed')
    expect(ctx.did).toBe('did:plc:x')
    expect(ctx.errorName).toBe('Error')
    expect(JSON.stringify(warn.mock.calls[0])).not.toContain('token=abc')
  })

  it('maps a lock that cannot be had to the busy message, not an expired session', async () => {
    restore.mockRejectedValue(new Error('wrapped', { cause: new OAuthLockUnavailableError('lock', new Error('lock timeout')) }))
    const err = await repoSession('did:plc:x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RepoError)
    expect(err).not.toBeInstanceOf(SessionExpiredError)
    expect((err as Error).message).toBe(COPY.session.busy)
    expect(warn).toHaveBeenCalledWith('oauth lock unavailable', { did: 'did:plc:x' })
  })

  it('does not wait on the lock again for the same account later in the same request', async () => {
    restore.mockRejectedValue(new Error('wrapped', { cause: new OAuthLockUnavailableError('lock', new Error('lock timeout')) }))
    await repoSession('did:plc:x').catch(() => {})
    expect(restore).toHaveBeenCalledTimes(1)
    const err = await repoSession('did:plc:x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RepoError)
    expect((err as Error).message).toBe(COPY.session.busy)
    expect(restore).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
    // Another account, and the next request, still try.
    restore.mockResolvedValue({ did: 'other' })
    await expect(repoSession('did:plc:y')).resolves.toEqual({ did: 'other' })
    requestMemo.clear()
    await expect(repoSession('did:plc:x')).resolves.toEqual({ did: 'other' })
  })

  it('does not remember a session that is gone, so a later restore in the request can still succeed', async () => {
    restore.mockRejectedValueOnce(new Error('gone')).mockResolvedValueOnce({ did: 'x' })
    await repoSession('did:plc:x').catch(() => {})
    await expect(repoSession('did:plc:x')).resolves.toEqual({ did: 'x' })
  })

  it('logs the class name, cause class, status and OAuth code, never the message', async () => {
    class TokenRefreshError extends Error {}
    class OAuthResponseError extends Error {
      status = 400
      error = 'invalid_grant'
      errorDescription = 'refresh token secret=zzz'
    }
    restore.mockRejectedValue(new TokenRefreshError('refresh token=abc', { cause: new OAuthResponseError('bad') }))
    await repoSession('did:plc:x').catch(() => {})
    const [, ctx] = warn.mock.calls[0] as [string, Record<string, unknown>]
    expect(ctx).toMatchObject({ did: 'did:plc:x', errorName: 'TokenRefreshError', causeName: 'OAuthResponseError', status: 400, error: 'invalid_grant' })
    expect(JSON.stringify(warn.mock.calls[0])).not.toMatch(/token=abc|secret=zzz/)
  })

  it('maps a lock failure inside an authenticated request to the busy message', async () => {
    const session = { fetchHandler: vi.fn().mockRejectedValue(new Error('x', { cause: new OAuthLockUnavailableError('connect', new Error('t')) })) }
    const err = await xrpc(session as never, 'GET', 'com.atproto.repo.listRecords').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RepoError)
    expect((err as Error).message).toBe(COPY.session.busy)
  })

  it('logs a lock failure inside a request and does not restore that account again in the same request', async () => {
    const session = { did: 'did:plc:x', fetchHandler: vi.fn().mockRejectedValue(new Error('x', { cause: new OAuthLockUnavailableError('lock', new Error('t')) })) }
    await xrpc(session as never, 'GET', 'com.atproto.repo.describeRepo').catch(() => {})
    expect(warn).toHaveBeenCalledWith('oauth lock unavailable', { did: 'did:plc:x', during: 'request' })
    const err = await repoSession('did:plc:x').catch((e: unknown) => e)
    expect((err as Error).message).toBe(COPY.session.busy)
    expect(restore).not.toHaveBeenCalled()
    // A later request on the same session fails at once too, without taking the lock again.
    const again = await xrpc(session as never, 'GET', 'com.atproto.repo.listRecords').catch((e: unknown) => e)
    expect((again as Error).message).toBe(COPY.session.busy)
    expect(session.fetchHandler).toHaveBeenCalledTimes(1)
  })

  it('lists every page of the image collection, not just the first five', async () => {
    const pages = 7
    const session = {
      did: 'did:plc:x',
      fetchHandler: vi.fn(async (url: string) => {
        const page = Number(new URL(url, 'https://pds.test').searchParams.get('cursor') ?? 0)
        const next = page + 1 < pages ? { cursor: String(page + 1) } : {}
        return Response.json({ ...next, records: [{ uri: `at://did:plc:x/app.bsky.actor.profile/r${page}`, cid: `c${page}`, value: {} }] })
      }),
    }
    const images = await listImages(session as never)
    expect(images.map((i) => i.rkey)).toEqual(Array.from({ length: pages }, (_, i) => `r${i}`))
  })

  it('stops when the server repeats a cursor instead of looping', async () => {
    let calls = 0
    const session = {
      did: 'did:plc:x',
      fetchHandler: vi.fn(async () => {
        // Guard so a regression fails here instead of looping forever.
        if (++calls > 60) throw new Error('listing never stopped')
        return Response.json({ cursor: 'same', records: [{ uri: 'at://did:plc:x/x/r1', cid: 'c', value: {} }] })
      }),
    }
    const images = await listImages(session as never)
    expect(session.fetchHandler).toHaveBeenCalledTimes(2)
    expect(images.map((i) => i.rkey)).toEqual(['r1'])
  })

  it('stops with an error after 50 pages instead of reading forever', async () => {
    const session = {
      did: 'did:plc:x',
      fetchHandler: vi.fn(async (url: string) => {
        const page = Number(new URL(url, 'https://pds.test').searchParams.get('cursor') ?? 0)
        if (page > 60) throw new Error('listing never stopped')
        return Response.json({ cursor: String(page + 1), records: [{ uri: `at://did:plc:x/x/r${page}`, cid: `c${page}`, value: {} }] })
      }),
    }
    await expect(listImages(session as never)).rejects.toBeInstanceOf(RepoError)
    expect(session.fetchHandler).toHaveBeenCalledTimes(50)
  })
})
