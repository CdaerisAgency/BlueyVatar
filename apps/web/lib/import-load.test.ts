import { emailHash } from '@blueyvatar/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetImport, loadImport, parseSourceParam } from './import-load'
import { pngBytes } from './testing/fixtures'
import { getStore } from './store'

const HASH = 'a'.repeat(64)

describe('parseSourceParam', () => {
  it.each([
    ['bluesky', { source: 'bluesky' }],
    ['gravatar:' + HASH, { source: 'gravatar', hash: HASH }],
    ['libravatar:' + HASH, { source: 'libravatar', hash: HASH }],
  ])('reads %s', (raw, want) => {
    expect(parseSourceParam(raw)).toEqual(want)
  })

  it.each([
    ['', 'empty'],
    ['myspace', 'unknown source'],
    ['bluesky:' + HASH, 'bluesky takes no hash'],
    ['gravatar', 'gravatar without a hash'],
    ['gravatar:' + HASH.toUpperCase(), 'hash in upper case'],
    ['gravatar:' + 'a'.repeat(63), 'hash too short'],
    ['libravatar:not-a-hash', 'hash is not hex'],
  ])('rejects %s (%s)', (raw) => {
    expect(parseSourceParam(raw)).toBeNull()
  })
})

describe('loadImport', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('rejects an unknown source before any fetch', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await expect(loadImport('did:plc:importunknownaaaaaaaaaa', 'myspace')).rejects.toThrow('Unknown import source.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('refuses an email hash the account has not linked, before any fetch', async () => {
    const did = 'did:plc:importunlinkedbbbbbbbbbbb'
    const other = 'did:plc:importotherccccccccccccccc'
    const email = 'someone-else@example.test'
    // The hash is linked, but to another account, so this one must not import from it.
    await getStore().links.link(emailHash(email), other, 'code')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    await expect(loadImport(did, `gravatar:${emailHash(email)}`)).rejects.toThrow('That email is not linked to your account.')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches again when asked for fresh bytes', async () => {
    const did = 'did:plc:importfreshdddddddddddddd'
    const email = 'fresh@example.test'
    await getStore().links.link(emailHash(email), did, 'code')
    const fetchSpy = vi.fn(async () => new Response(pngBytes(80, 80), { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const raw = `gravatar:${emailHash(email)}`

    await loadImport(did, raw)
    await loadImport(did, raw, { fresh: true })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('fetches again once the kept copy is forgotten', async () => {
    const did = 'did:plc:importforgetgggggggggggggg'
    const email = 'forget@example.test'
    await getStore().links.link(emailHash(email), did, 'code')
    const fetchSpy = vi.fn(async () => new Response(pngBytes(80, 80), { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const raw = `gravatar:${emailHash(email)}`

    await loadImport(did, raw)
    forgetImport(did, raw)
    await loadImport(did, raw)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('shares one fetch between loads of the same account and email', async () => {
    const did = 'did:plc:importsharedhhhhhhhhhhhhhh'
    const email = 'shared@example.test'
    await getStore().links.link(emailHash(email), did, 'code')
    const fetchSpy = vi.fn(async () => new Response(pngBytes(80, 80), { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const raw = `gravatar:${emailHash(email)}`

    const first = await loadImport(did, raw)
    const second = await loadImport(did, raw)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
  })

  it('refuses another account the kept copy of an email it has not linked', async () => {
    const did = 'did:plc:importkeptiiiiiiiiiiiiiiii'
    const stranger = 'did:plc:importstrangerjjjjjjjjjjjj'
    const email = 'kept@example.test'
    await getStore().links.link(emailHash(email), did, 'code')
    const fetchSpy = vi.fn(async () => new Response(pngBytes(80, 80), { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const raw = `gravatar:${emailHash(email)}`
    await loadImport(did, raw)

    await expect(loadImport(stranger, raw)).rejects.toThrow('That email is not linked to your account.')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('refuses the kept copy once the account has released the email', async () => {
    const did = 'did:plc:importreleasekkkkkkkkkkkkkk'
    const email = 'released@example.test'
    await getStore().links.link(emailHash(email), did, 'code')
    const fetchSpy = vi.fn(async () => new Response(pngBytes(80, 80), { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const raw = `gravatar:${emailHash(email)}`
    await loadImport(did, raw)
    await getStore().links.releaseAll(did)

    await expect(loadImport(did, raw)).rejects.toThrow('That email is not linked to your account.')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
