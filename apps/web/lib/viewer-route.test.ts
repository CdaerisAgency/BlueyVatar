import { describe, expect, it, vi } from 'vitest'

const cur = vi.fn()
vi.mock('./viewer', () => ({ currentViewer: () => cur() }))

import { GET } from '../app/api/viewer/route'
import { viewerPayload } from './viewer-core'

describe('GET /api/viewer', () => {
  it('returns signed out, uncached', async () => {
    cur.mockResolvedValue(null)
    const res = await GET()
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.json()).toEqual({ signedIn: false })
  })
  it('/api/viewer response is private and not stored', async () => {
    cur.mockResolvedValue({ did: 'did:plc:x', handle: 'ann.bsky.social' })
    const cc = (await GET()).headers.get('cache-control') ?? ''
    expect(cc).toContain('private')
    expect(cc).toContain('no-store')
  })
  it('returns the handle and initial when signed in', async () => {
    cur.mockResolvedValue({ did: 'did:plc:x', handle: 'ann.bsky.social' })
    expect(await (await GET()).json()).toEqual({ signedIn: true, name: 'ann.bsky.social', initial: 'A', avatarSrc: 'http://localhost:3001/u/did%3Aplc%3Ax?s=88&d=404' })
  })
  it('falls back to the DID when the handle is missing', () => {
    expect(viewerPayload({ did: 'did:plc:x', handle: null })).toEqual({ signedIn: true, name: 'did:plc:x', initial: '?', avatarSrc: null })
  })
  // #424: a failed lookup used to answer 200 "signed out", which left a signed-in person on the Sign in link.
  it('answers 503, uncached, when the session lookup fails, so the browser retries', async () => {
    cur.mockRejectedValue(new Error('x'))
    const res = await GET()
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.json()).not.toHaveProperty('signedIn')
  })
})
