import { describe, expect, it, vi } from 'vitest'
import { handleRecord, type IndexWrites } from './handlers.js'

function fakeDb(): IndexWrites {
  return {
    upsertImage: vi.fn(), deleteImage: vi.fn(), upsertProfile: vi.fn(), deleteProfile: vi.fn(),
    upsertClaim: vi.fn(), deleteClaim: vi.fn(), upsertProfileLink: vi.fn(), deleteProfileLink: vi.fn(), setRepoStatus: vi.fn(), purgeImages: vi.fn(),
  } as unknown as IndexWrites
}

describe('indexer handlers', () => {
  it('indexes an image with its rating', async () => {
    const db = fakeDb()
    await handleRecord({
      did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: '3k', action: 'create',
      record: {
        image: { $type: 'blob', ref: { $link: 'bafyimg' }, mimeType: 'image/png', size: 100 },
        labels: { $type: 'com.atproto.label.defs#selfLabels', values: [{ val: 'nudity' }] },
        isDefault: true, createdAt: '2026-11-03T00:00:00Z',
      },
    }, db)
    expect(db.upsertImage).toHaveBeenCalledWith(expect.objectContaining({ cid: 'bafyimg', rating: 'pg', isDefault: true }))
  })
  it('indexes the crop parameters and drops a malformed crop', async () => {
    const db = fakeDb()
    const image = { $type: 'blob', ref: { $link: 'bafycrop' }, mimeType: 'image/png', size: 100 }
    const put = (crop: unknown) =>
      handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'c', action: 'create', record: { image, crop, createdAt: '2026-11-03T00:00:00Z' } }, db)
    await put({ x: 100, y: 200, size: 5000 })
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ crop: { x: 100, y: 200, size: 5000 } }))
    await put({ x: 0.5, y: 0.5, size: 0.5 })
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ crop: null }))
    await put(undefined)
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ crop: null }))
  })

  it('removes the indexed row when an update has no valid image, so the old image stops serving', async () => {
    const db = { ...fakeDb(), deleteImage: vi.fn(async () => 'bafyold') } as unknown as IndexWrites
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'bad', action: 'update', record: { image: 'not-a-blob', createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertImage).not.toHaveBeenCalled()
    expect(db.deleteImage).toHaveBeenCalledWith('did:plc:a', 'bad')
    expect(db.purgeImages).toHaveBeenCalledWith('did:plc:a', ['bafyold'])
  })
  it('does not purge the other images of the DID when no row matched the removed record', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'missing', action: 'update', record: { image: 'not-a-blob', createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.purgeImages).not.toHaveBeenCalled()
  })
  it('indexes purpose, caption, and sort, and treats a missing purpose as avatar', async () => {
    const db = fakeDb()
    const image = { $type: 'blob', ref: { $link: 'bafygal' }, mimeType: 'image/png', size: 100 }
    await handleRecord({
      did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'g1', action: 'create',
      record: { image, purpose: 'gallery', caption: 'Hello', sort: 2, createdAt: '2026-11-03T00:00:00Z' },
    }, db)
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ purpose: 'gallery', caption: 'Hello', sort: 2 }))
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'a1', action: 'create', record: { image, createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ purpose: 'avatar', caption: null, sort: null }))
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'g2', action: 'create', record: { image, purpose: 'gallery', caption: 'x'.repeat(200), sort: 1.5, createdAt: '2026-11-03T00:00:00Z' } }, db)
    const last = (db.upsertImage as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]
    expect(last.caption).toHaveLength(140)
    expect(last.sort).toBeNull()
  })
  it('deletes and purges on image delete', async () => {
    const db = { ...fakeDb(), deleteImage: vi.fn(async () => 'bafy3k') } as unknown as IndexWrites
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: '3k', action: 'delete' }, db)
    expect(db.deleteImage).toHaveBeenCalledWith('did:plc:a', '3k')
    expect(db.purgeImages).toHaveBeenCalledWith('did:plc:a', ['bafy3k'])
  })
  it('passes backgroundColor through with the rest of the com.blueyvatar.profile record', async () => {
    const db = fakeDb()
    const record = { backgroundColor: '#1f4e9b', createdAt: '2026-11-03T00:00:00Z' }
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.profile', rkey: 'self', action: 'update', record }, db)
    expect(db.upsertProfile).toHaveBeenCalledWith('did:plc:a', record)
  })
  it('passes languages, socialLinks, and wallets through unchanged', async () => {
    const db = fakeDb()
    const record = {
      languages: [{ tag: 'en', primary: true }],
      socialLinks: [{ url: 'https://a.test/' }],
      wallets: [{ chain: 'Bitcoin', address: 'abc', visible: false }],
      createdAt: '2026-11-03T00:00:00Z',
    }
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.profile', rkey: 'self', action: 'update', record }, db)
    expect(db.upsertProfile).toHaveBeenCalledWith('did:plc:a', record)
  })
  it('purges indexed images and the Bluesky avatar when the profile changes, so a label change takes effect', async () => {
    const db = fakeDb()
    await handleRecord({
      did: 'did:plc:a', collection: 'app.bsky.actor.profile', rkey: 'self', action: 'update',
      record: {
        avatar: { $type: 'blob', ref: { $link: 'bafyavatar' }, mimeType: 'image/jpeg', size: 10 },
        labels: { $type: 'com.atproto.label.defs#selfLabels', values: [{ val: '!no-unauthenticated' }] },
      },
    }, db)
    expect(db.purgeImages).toHaveBeenCalledWith('did:plc:a', undefined, { warm: true })
    expect(db.purgeImages).toHaveBeenCalledWith('did:plc:a', ['bafyavatar'], { warm: true })
  })
  it.each(['org.tangled.actor.profile', 'sh.tangled.actor.profile'])('purges and warms the avatar when %s changes', async (collection) => {
    const db = fakeDb()
    await handleRecord({
      did: 'did:plc:a', collection, rkey: 'self', action: 'update',
      record: { avatar: { $type: 'blob', ref: { $link: 'bafytangled' }, mimeType: 'image/png', size: 10 } },
    }, db)
    expect(db.purgeImages).toHaveBeenCalledWith('did:plc:a', undefined, { warm: true })
    expect(db.purgeImages).toHaveBeenCalledWith('did:plc:a', ['bafytangled'], { warm: true })
    expect(db.upsertProfile).not.toHaveBeenCalled()
  })
  it.each(['org.tangled.actor.profile', 'sh.tangled.actor.profile'])('purges once when %s is deleted', async (collection) => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection, rkey: 'self', action: 'delete' }, db)
    expect(db.purgeImages).toHaveBeenCalledTimes(1)
  })
  it('purges once when the Bluesky profile is deleted', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.profile', rkey: 'self', action: 'delete' }, db)
    expect(db.purgeImages).toHaveBeenCalledTimes(1)
  })
  it('indexes link records with their CID and deletes them', async () => {
    const db = fakeDb()
    await handleRecord({
      did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: '3l', cid: 'bafylink', action: 'create',
      record: { url: 'https://a.test/', title: 'A', createdAt: '2026-11-03T00:00:00Z' },
    }, db)
    expect(db.upsertProfileLink).toHaveBeenCalledWith({ did: 'did:plc:a', rkey: '3l', cid: 'bafylink', url: 'https://a.test/', title: 'A', createdAt: '2026-11-03T00:00:00.000Z' })
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: '3l', action: 'delete' }, db)
    expect(db.deleteProfileLink).toHaveBeenCalledWith('did:plc:a', '3l')
  })
  it('replaces an invalid createdAt with a valid timestamp', async () => {
    const db = fakeDb()
    const image = { $type: 'blob', ref: { $link: 'bafybad' }, mimeType: 'image/png', size: 100 }
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'bad', action: 'create', record: { image, createdAt: 'not a date' } }, db)
    const row = (db.upsertImage as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]
    expect(Number.isNaN(Date.parse(row.createdAt))).toBe(false)
  })
  it('strips NUL characters, which Postgres rejects, from text and keys', async () => {
    const db = fakeDb()
    const image = { $type: 'blob', ref: { $link: 'bafynul' }, mimeType: 'image/png', size: 100 }
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'nul', action: 'create', record: { image, purpose: 'gallery', caption: 'Hi\u0000there', createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ caption: 'Hithere' }))
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.profile', rkey: 'self', action: 'create', record: { displayName: 'a\u0000b', ['x\u0000y']: 1 } }, db)
    expect(db.upsertProfile).toHaveBeenLastCalledWith('did:plc:a', { displayName: 'ab', xy: 1 })
  })
  it('writes nothing for a link record without a string url or a CID', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: 'l1', cid: 'bafylink', action: 'create', record: { url: 42, createdAt: '2026-11-03T00:00:00Z' } }, db)
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: 'l2', action: 'create', record: { url: 'https://a.test/', createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertProfileLink).not.toHaveBeenCalled()
  })
  it('keeps a link with a non-string title and no createdAt, with a null title and a valid timestamp', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: 'l3', cid: 'bafylink3', action: 'create', record: { url: 'https://a.test/', title: 7 } }, db)
    const row = (db.upsertProfileLink as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0]
    expect(row.title).toBeNull()
    expect(Number.isNaN(Date.parse(row.createdAt))).toBe(false)
  })
  it('deletes the profile and claim when an update arrives with no record body', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.profile', rkey: 'self', action: 'update' }, db)
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.claim', rkey: 'c1', action: 'update' }, db)
    expect(db.upsertProfile).not.toHaveBeenCalled()
    expect(db.upsertClaim).not.toHaveBeenCalled()
    expect(db.deleteProfile).toHaveBeenCalledWith('did:plc:a')
    expect(db.deleteClaim).toHaveBeenCalledWith('did:plc:a', 'c1')
  })
  it('stores a gallery image with a non-string caption as no caption and a non-integer sort as no sort', async () => {
    const db = fakeDb()
    const image = { $type: 'blob', ref: { $link: 'bafyodd' }, mimeType: 'image/png', size: 100 }
    await handleRecord({ did: 'did:plc:a', collection: 'com.blueyvatar.image', rkey: 'odd', action: 'create', record: { image, purpose: 'gallery', caption: 42, sort: '3', createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertImage).toHaveBeenLastCalledWith(expect.objectContaining({ caption: null, sort: null }))
  })
  it('normalizes a createdAt that JS parses but Postgres rejects, such as Feb 30', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: 'feb', cid: 'bafyfeb', action: 'create', record: { url: 'https://a.test/', createdAt: '2026-02-30T00:00:00Z' } }, db)
    expect(db.upsertProfileLink).toHaveBeenLastCalledWith(expect.objectContaining({ createdAt: '2026-03-02T00:00:00.000Z' }))
  })
  it('does not index a link whose url is over the indexed size, and removes its earlier row', async () => {
    const db = fakeDb()
    const url = `https://a.test/${'a'.repeat(2000)}`
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: 'long', cid: 'bafylong', action: 'update', record: { url, createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertProfileLink).not.toHaveBeenCalled()
    expect(db.deleteProfileLink).toHaveBeenCalledWith('did:plc:a', 'long')
  })
  it('caps a link title at 300 characters', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'app.bsky.actor.link', rkey: 'title', cid: 'bafytitle', action: 'create', record: { url: 'https://a.test/', title: 'x'.repeat(400), createdAt: '2026-11-03T00:00:00Z' } }, db)
    expect(db.upsertProfileLink).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'x'.repeat(300) }))
  })
  it('ignores collections the indexer does not read', async () => {
    const db = fakeDb()
    await handleRecord({ did: 'did:plc:a', collection: 'com.example.other', rkey: 'x', action: 'create', record: { createdAt: '2026-11-03T00:00:00Z' } }, db)
    for (const fn of Object.values(db)) expect(fn).not.toHaveBeenCalled()
  })
})
