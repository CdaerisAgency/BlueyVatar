import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The store keeps module state, so each test loads a fresh copy.
type Store = typeof import('./viewer-store')

const signedIn = { signedIn: true, name: 'ann.bsky.social', initial: 'A', avatarSrc: null }
const signedOut = { signedIn: false }
const ok = (body: unknown) => ({ ok: true, json: async () => body })
const fail = (status = 503) => ({ ok: false, status, json: async () => ({ error: 'unavailable' }) })

/** A window with only what the store uses: addEventListener and removeEventListener. */
function fakeWindow() {
  const target = new EventTarget()
  return Object.assign(target, {
    show: (persisted: boolean) => target.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })),
  })
}

describe('viewer store', () => {
  const fetchMock = vi.fn()
  let win: ReturnType<typeof fakeWindow>
  let store: Store

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    fetchMock.mockReset().mockImplementation(async () => ok(signedIn))
    vi.stubGlobal('fetch', fetchMock)
    win = fakeWindow()
    vi.stubGlobal('window', win)
    store = await import('./viewer-store')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is unknown on the server and before the first answer', () => {
    expect(store.getServerViewer()).toBeNull()
    expect(store.getViewer()).toBeNull()
  })

  it('makes one request for all subscribers and tells each of them', async () => {
    const a = vi.fn()
    const b = vi.fn()
    store.subscribeViewer(a)
    store.subscribeViewer(b)
    store.subscribeViewer(vi.fn())
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/viewer')
    expect(store.getViewer()).toEqual(signedIn)
    expect(a).toHaveBeenCalled()
    expect(b).toHaveBeenCalled()
  })

  // #424: a failed first request used to stick at "signed out" for the whole page load.
  it('retries a failed request and never reports signed out in between', async () => {
    fetchMock.mockImplementationOnce(async () => fail(503)).mockImplementationOnce(async () => {
      throw new TypeError('network')
    })
    const seen: unknown[] = []
    store.subscribeViewer(() => seen.push(store.getViewer()))
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(seen).toEqual([signedIn])
  })

  it('retries a body that is not a viewer', async () => {
    fetchMock.mockImplementationOnce(async () => ok('<html>')).mockImplementationOnce(async () => ({ ok: true, json: async () => Promise.reject(new SyntaxError('bad')) }))
    store.subscribeViewer(vi.fn())
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(store.getViewer()).toEqual(signedIn)
  })

  it('falls back to signed out after every retry fails, so a visitor can still sign in', async () => {
    fetchMock.mockImplementation(async () => fail(500))
    store.subscribeViewer(vi.fn())
    await vi.advanceTimersByTimeAsync(1000)
    expect(store.getViewer()).toBeNull()
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(store.RETRY_DELAYS_MS.length)
    expect(store.getViewer()).toEqual(signedOut)
  })

  it('keeps a signed-out answer', async () => {
    fetchMock.mockImplementation(async () => ok(signedOut))
    store.subscribeViewer(vi.fn())
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(store.getViewer()).toEqual(signedOut)
  })

  it('asks again when a page comes back from the Back/forward cache, and not on a normal pageshow', async () => {
    store.subscribeViewer(vi.fn())
    await vi.runAllTimersAsync()
    win.show(false)
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fetchMock.mockImplementation(async () => ok(signedOut))
    win.show(true)
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(store.getViewer()).toEqual(signedOut)
  })

  it('keeps a signed-in header when a Back/forward cache refresh fails every retry', async () => {
    store.subscribeViewer(vi.fn())
    await vi.runAllTimersAsync()
    fetchMock.mockImplementation(async () => fail(503))
    win.show(true)
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(1 + store.RETRY_DELAYS_MS.length)
    expect(store.getViewer()).toEqual(signedIn)
  })

  it('lets a newer request win over an older one still retrying', async () => {
    fetchMock.mockImplementationOnce(async () => fail())
    store.subscribeViewer(vi.fn())
    await vi.advanceTimersByTimeAsync(0)
    fetchMock.mockImplementation(async () => ok(signedOut))
    win.show(true)
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(store.getViewer()).toEqual(signedOut)
  })

  it('stops telling a subscriber after it unsubscribes', async () => {
    const fn = vi.fn()
    store.subscribeViewer(vi.fn())
    const off = store.subscribeViewer(fn)
    off()
    await vi.runAllTimersAsync()
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('parseViewer', () => {
  it('accepts the two payload shapes and nothing else', async () => {
    const { parseViewer } = await import('./viewer-store')
    expect(parseViewer({ signedIn: false })).toEqual(signedOut)
    expect(parseViewer({ signedIn: true, name: 'n', initial: 'N', avatarSrc: 'https://x/u' })).toEqual({ signedIn: true, name: 'n', initial: 'N', avatarSrc: 'https://x/u' })
    expect(parseViewer({ signedIn: true })).toBeNull()
    expect(parseViewer({ error: 'unavailable' })).toBeNull()
    expect(parseViewer(null)).toBeNull()
    expect(parseViewer('signedIn')).toBeNull()
  })
})
