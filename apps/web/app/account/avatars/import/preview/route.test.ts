import { emailHash } from '@blueyvatar/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getStore } from '../../../../../lib/store'
import { GET } from './route'

const h = vi.hoisted(() => ({ did: null as string | null }))
vi.mock('../../../../../lib/auth', () => ({ currentDid: async () => h.did }))

// A solid 80x80 PNG, the smallest size `validateImageBytes` accepts.
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAFAAAABQCAIAAAABc2X6AAAAuklEQVR4nO3YgQ2AMAwDwY7DTJ2OUVki6KX2pAwAdRL7s579XlUr/wI/TGEtbYYtLVuaLdX2KHhIWqKlLA0e0BI8vKAcAGoFKKylzbClZUuzpd4t2JKkJVrK0uABLcHD2iTh4fwTuHicXhSuFaCwlraDFtatjRb6t2CLUlaoqUsDR7QEjysTRIezj+Bi8fpReHdi/BrfeLOU6WhxgakAAAAAElFTkSuQmCC', 'base64'))

const preview = (source: string) => new Request(`http://localhost/account/avatars/import/preview?source=${encodeURIComponent(source)}`)

describe('import preview route', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    h.did = null
  })

  it('answers not found without a signed-in account, before any fetch', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const res = await GET(preview('gravatar:' + 'a'.repeat(64)))
    expect(res.status).toBe(404)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('serves the image as PNG with nosniff and a sandboxed CSP, and never caches it', async () => {
    const did = 'did:plc:previewrouteaaaaaaaaaaaaaa'
    const email = 'preview-route@example.test'
    await getStore().links.link(emailHash(email), did, 'code')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { headers: { 'content-type': 'image/png' } })))
    h.did = did

    const res = await GET(preview(`gravatar:${emailHash(email)}`))

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG)
  })
})
