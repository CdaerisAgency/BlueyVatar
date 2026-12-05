import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type pg from 'pg'
import { emailHash, imagePath } from '@blueyvatar/core'
import { createApp } from './app.js'
import {
  FIXTURE_PDS, FIXTURE_WARNING, FixtureResolver, assertFixtureResolverAllowed, isFixtureIdentifier, selectResolver, type FixtureRepoLookup,
} from './fixture-resolver.js'
import type { AvatarResolver, Identity } from './resolver.js'
import { MemoryIndexStore } from './store.js'
import { baseDeps } from './test/harness.js'

const FIX_DID = 'did:plc:zzltaaaaaaaaaaaaaaaaaaaa'
const FIX_HANDLE = 'lt0.loadtest.invalid'
const FIX_CID = 'bafkreizzltaaaa'
const REAL: Identity = { did: 'did:plc:abc123', handle: 'alice.test', pds: 'https://pds.test' }
const ORIGINAL = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])

/** Spy resolver standing in for AtprotoResolver; every method records a call. */
function spyResolver() {
  return {
    resolveIdentity: vi.fn(async () => REAL),
    candidates: vi.fn(async () => []),
    galleryItems: vi.fn(async () => []),
    getRecord: vi.fn(async () => ({ real: true })),
    getBlob: vi.fn(async () => new Uint8Array([9])),
    repoApps: vi.fn(async () => [{ id: 'x', name: 'X', url: 'https://x.test' }]),
  } satisfies AvatarResolver
}

function setup() {
  const index = new MemoryIndexStore()
  index.images.set(FIX_DID, [{ rkey: 'lt1', cid: FIX_CID, mimeType: 'image/jpeg', rating: 'g', isDefault: true, createdAt: '2026-12-01T00:00:00Z' }])
  const repos = vi.fn<FixtureRepoLookup>(async ({ kind, value }) =>
    (kind === 'did' ? value === FIX_DID : value.toLowerCase() === FIX_HANDLE) ? { did: FIX_DID, handle: FIX_HANDLE } : null)
  const original = vi.fn(async () => ORIGINAL)
  const fallback = spyResolver()
  const resolver = new FixtureResolver({ index, repos, original, fallback })
  return { index, repos, original, fallback, resolver }
}

const fallbackCalls = (f: ReturnType<typeof spyResolver>) =>
  Object.values(f).reduce((n, fn) => n + fn.mock.calls.length, 0)

describe('assertFixtureResolverAllowed', () => {
  it('is off when the flag is absent or not exactly "1"', () => {
    expect(assertFixtureResolverAllowed({ FLY_APP_NAME: 'blueyvatar-delivery', NODE_ENV: 'production' })).toBe(false)
    expect(assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: 'true', FLY_APP_NAME: 'blueyvatar-delivery' })).toBe(false)
    expect(assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '0', FLY_APP_NAME: 'blueyvatar-delivery' })).toBe(false)
  })

  it('refuses to start on the production app', () => {
    expect(() => assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: 'blueyvatar-delivery', NODE_ENV: 'production' }))
      .toThrow(/Refusing to start.*FLY_APP_NAME is "blueyvatar-delivery"/)
  })

  it('refuses an app name that only contains staging', () => {
    expect(() => assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: 'blueyvatar-staging-delivery' })).toThrow(/Refusing to start/)
  })

  it('allows a -staging app', () => {
    expect(assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: 'blueyvatar-delivery-staging', NODE_ENV: 'production' })).toBe(true)
  })

  it('allows an unset FLY_APP_NAME only outside production', () => {
    expect(assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1' })).toBe(true)
    expect(assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: '', NODE_ENV: 'development' })).toBe(true)
    expect(() => assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1', NODE_ENV: 'production' })).toThrow(/NODE_ENV=production/)
    expect(() => assertFixtureResolverAllowed({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: '  ', NODE_ENV: 'production' })).toThrow(/NODE_ENV=production/)
  })
})

describe('selectResolver', () => {
  const pool = {} as pg.Pool
  const index = new MemoryIndexStore()

  it('returns the real resolver when the flag is off', () => {
    const real = spyResolver()
    const warn = vi.fn()
    expect(selectResolver({ FLY_APP_NAME: 'blueyvatar-delivery' }, { real: () => real, index, pool, warn })).toBe(real)
    expect(warn).not.toHaveBeenCalled()
  })

  it('throws for the production app name', () => {
    expect(() => selectResolver({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: 'blueyvatar-delivery' }, { real: spyResolver, index, pool, warn: vi.fn() }))
      .toThrow(/Refusing to start/)
  })

  it('uses the fixture resolver on a -staging app and warns', () => {
    const warn = vi.fn()
    const r = selectResolver({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: 'blueyvatar-delivery-staging', NODE_ENV: 'production' }, { real: spyResolver, index, pool, warn })
    expect(r).toBeInstanceOf(FixtureResolver)
    expect(warn).toHaveBeenCalledWith(FIXTURE_WARNING)
  })

  it('needs a database', () => {
    expect(() => selectResolver({ LOADTEST_FIXTURE_RESOLVER: '1', FLY_APP_NAME: 'blueyvatar-delivery-staging' }, { real: spyResolver, index, warn: vi.fn() }))
      .toThrow(/needs DATABASE_URL/)
  })
})

describe('isFixtureIdentifier', () => {
  it('matches the seed shapes only', () => {
    expect(isFixtureIdentifier({ kind: 'did', value: FIX_DID })).toBe(true)
    expect(isFixtureIdentifier({ kind: 'handle', value: 'LT5.LoadTest.Invalid' })).toBe(true)
    expect(isFixtureIdentifier({ kind: 'did', value: 'did:plc:abc123' })).toBe(false)
    expect(isFixtureIdentifier({ kind: 'handle', value: 'alice.bsky.social' })).toBe(false)
  })
})

describe('FixtureResolver', () => {
  const realFetch = globalThis.fetch
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => { throw new Error('network call in fixture test') }) as unknown as typeof fetch
  })
  afterEach(() => { globalThis.fetch = realFetch })

  it('serves a seeded fixture account without the real resolver or the network', async () => {
    const { resolver, fallback, original } = setup()
    const id = await resolver.resolveIdentity({ kind: 'handle', value: FIX_HANDLE })
    expect(id).toEqual({ did: FIX_DID, handle: FIX_HANDLE, pds: FIXTURE_PDS })
    expect(await resolver.resolveIdentity({ kind: 'did', value: FIX_DID })).toEqual(id)
    expect(await resolver.candidates(id!)).toEqual([{ source: 'blueyvatar-default', did: FIX_DID, blob: { cid: FIX_CID, mimeType: 'image/jpeg' }, rating: 'g', updatedAt: '2026-12-01T00:00:00Z' }])
    expect(await resolver.galleryItems(id!)).toEqual([])
    expect(await resolver.getRecord(id!, 'app.bsky.actor.profile', 'self')).toBeNull()
    expect(await resolver.getBlob(id!, FIX_CID)).toBe(ORIGINAL)
    expect(await resolver.getBlob(id!, FIX_CID)).toBe(ORIGINAL)
    expect(await resolver.repoApps(id!)).toEqual([])
    expect(original).toHaveBeenCalledTimes(1)
    expect(fallbackCalls(fallback)).toBe(0)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('caches identities', async () => {
    const { resolver, repos } = setup()
    await resolver.resolveIdentity({ kind: 'did', value: FIX_DID })
    await resolver.resolveIdentity({ kind: 'did', value: FIX_DID })
    expect(repos).toHaveBeenCalledTimes(1)
  })

  it('returns null for an unseeded fixture identifier and never falls through', async () => {
    const { resolver, fallback } = setup()
    expect(await resolver.resolveIdentity({ kind: 'did', value: 'did:plc:zzltnotseeded' })).toBeNull()
    expect(await resolver.resolveIdentity({ kind: 'handle', value: 'lt999.loadtest.invalid' })).toBeNull()
    const unseeded: Identity = { did: 'did:plc:zzltnotseeded', handle: null, pds: FIXTURE_PDS }
    expect(await resolver.candidates(unseeded)).toEqual([])
    expect(fallbackCalls(fallback)).toBe(0)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('sends every other identifier to the real resolver', async () => {
    const { resolver, fallback, repos } = setup()
    expect(await resolver.resolveIdentity({ kind: 'handle', value: 'alice.test' })).toBe(REAL)
    await resolver.candidates(REAL)
    await resolver.galleryItems(REAL)
    expect(await resolver.getRecord(REAL, 'c', 'r')).toEqual({ real: true })
    expect(await resolver.getBlob(REAL, 'bafy')).toEqual(new Uint8Array([9]))
    expect(await resolver.repoApps(REAL)).toHaveLength(1)
    for (const fn of Object.values(fallback)) expect(fn).toHaveBeenCalledTimes(1)
    expect(repos).not.toHaveBeenCalled()
  })

  it('treats every identifier as a fixture when there is no fallback (local runs)', async () => {
    const { index, repos, original } = setup()
    const resolver = new FixtureResolver({ index, repos, original })
    expect(await resolver.resolveIdentity({ kind: 'did', value: 'did:plc:abc123' })).toBeNull()
    expect(repos).toHaveBeenCalledWith({ kind: 'did', value: 'did:plc:abc123' })
  })

  it('applies the simulated delays', async () => {
    const { index, repos, original } = setup()
    const sleep = vi.fn(async () => {})
    const resolver = new FixtureResolver({ index, repos, original, coldMs: 25, blobMs: 40, sleep })
    const id = await resolver.resolveIdentity({ kind: 'did', value: FIX_DID })
    await resolver.resolveIdentity({ kind: 'did', value: FIX_DID })
    await resolver.getBlob(id!, FIX_CID)
    expect(sleep.mock.calls).toEqual([[25], [40]])
  })

  it('answers /u?d=404 (the pre-run check) for a fixture handle through the app with no network', async () => {
    const { resolver, index, fallback } = setup()
    const app = createApp(baseDeps({ index, resolver }))
    const res = await app.request(`/u/${FIX_HANDLE}?s=128&d=404`)
    expect(res.status).toBeGreaterThanOrEqual(300)
    expect(res.status).toBeLessThan(400)
    expect(res.headers.get('location')).toContain(encodeURIComponent(FIX_DID))
    expect(fallbackCalls(fallback)).toBe(0)
    expect(globalThis.fetch).not.toHaveBeenCalled()
    // An unseeded fixture handle is a 404, which is what the check sees when the flag is off.
    expect((await app.request('/u/lt999.loadtest.invalid?s=128&d=404')).status).toBe(404)
  })

  it('serves /avatar, /img, and /profile for a fixture account with no network', async () => {
    const { resolver, index, fallback, original } = setup()
    index.emails.set(emailHash('lt-0@loadtest.invalid'), FIX_DID)
    const resize = vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    const app = createApp(baseDeps({ index, resolver, resize, imgSigningSecret: 'lt-secret' }))
    const avatar = await app.request(`/avatar/${emailHash('lt-0@loadtest.invalid')}?s=128&d=404`)
    expect(avatar.status).toBeGreaterThanOrEqual(300)
    expect(avatar.status).toBeLessThan(400)
    const img = await app.request(imagePath('lt-secret', FIX_DID, FIX_CID, 128, 'png'))
    expect(img.status).toBe(200)
    expect(resize).toHaveBeenCalledWith(expect.objectContaining({ input: ORIGINAL, size: 128 }))
    expect(original).toHaveBeenCalledTimes(1)
    const profile = await app.request(`/profile/${FIX_HANDLE}`)
    expect(profile.status).toBe(200)
    expect((await profile.json()).did).toBe(FIX_DID)
    expect(fallbackCalls(fallback)).toBe(0)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('retries the synthetic image after a failed first attempt', async () => {
    const { index, repos } = setup()
    const original = vi.fn<() => Promise<Uint8Array>>().mockRejectedValueOnce(new Error('fork failed')).mockResolvedValue(ORIGINAL)
    const resolver = new FixtureResolver({ index, repos, original })
    const id = (await resolver.resolveIdentity({ kind: 'did', value: FIX_DID }))!
    await expect(resolver.getBlob(id, FIX_CID)).rejects.toThrow('fork failed')
    expect(await resolver.getBlob(id, FIX_CID)).toBe(ORIGINAL)
  })
})
