import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@blueyvatar/core/settings'
import { createApp } from '../app.js'
import { setup } from '../test/harness.js'

const hdr = { 'cf-connecting-ip': '203.0.113.60' }

function defaultApp(over: Partial<typeof DEFAULT_SETTINGS> = {}) {
  const { deps } = setup()
  const resize = vi.fn(async () => new Uint8Array([1, 2, 3]))
  deps.resize = resize
  deps.settings = { current: () => ({ ...DEFAULT_SETTINGS, anonymousDaily: 1, ...over }) }
  return { app: createApp(deps), resize }
}

describe('default images', () => {
  it('rejects size 0 before any resize', async () => {
    const { app, resize } = defaultApp()
    const res = await app.request('/default/mp/0.png?seed=x', { headers: hdr })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('invalid_size')
    expect(resize).not.toHaveBeenCalled()
  })

  it('rejects a seed longer than 200 characters before any resize', async () => {
    const { app, resize } = defaultApp()
    const res = await app.request(`/default/mp/80.png?seed=${'x'.repeat(201)}`, { headers: hdr })
    expect(res.status).toBe(400)
    expect(resize).not.toHaveBeenCalled()
  })

  it('redirects to the over-limit image without resizing once the anonymous daily limit is reached', async () => {
    const { app, resize } = defaultApp({ anonymousDaily: 1 })
    expect((await app.request('/default/mp/80.png?seed=a', { headers: hdr })).status).toBe(200)
    const res = await app.request('/default/mp/80.png?seed=b', { headers: hdr })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/default/over-limit/80.png')
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
    expect(resize).toHaveBeenCalledTimes(1)
  })
})
