import { emailHash } from '@blueyvatar/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadImport, parseSourceParam } from './import-load'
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
})
