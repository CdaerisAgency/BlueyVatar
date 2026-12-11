import { describe, expect, it, vi } from 'vitest'
import { IMAGE_SIZE_LADDER, imagePath } from '@blueyvatar/core'
import { CloudflarePurger } from './cloudflare.js'

const ok = () => new Response('{}', { status: 200 })

describe('CloudflarePurger', () => {
  it('purges the size ladder by URL in batches of at most 100', async () => {
    const fetch = vi.fn(async (..._args: Parameters<typeof globalThis.fetch>) => ok())
    const p = new CloudflarePurger({ zoneId: 'z', apiToken: 't', publicUrl: 'https://blueyvatar.com/', signingSecret: 's', fetch })
    await p.purge('did:plc:a', ['bafya', 'bafyb', 'bafyc'])
    const bodies = fetch.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).files as string[])
    expect(bodies.map((b) => b.length)).toEqual([100, 100, 25])
    expect(bodies[0]![0]).toBe(`https://blueyvatar.com${imagePath('s', 'did:plc:a', 'bafya', 16, 'png')}`)
    expect(fetch.mock.calls[0]![0]).toBe('https://api.cloudflare.com/client/v4/zones/z/purge_cache')
  })
  it('purges exactly the canonical URLs: ladder sizes, with each allowed quality for JPEG and WebP', async () => {
    const fetch = vi.fn(async (..._args: Parameters<typeof globalThis.fetch>) => ok())
    await new CloudflarePurger({ zoneId: 'z', apiToken: 't', publicUrl: 'https://blueyvatar.com', signingSecret: 's', fetch }).purge('did:plc:a', ['bafya'])
    const files = JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string).files as string[]
    const signed = (size: number, fmt: 'png' | 'jpeg' | 'webp', q?: number) => `https://blueyvatar.com${imagePath('s', 'did:plc:a', 'bafya', size, fmt, q)}`
    expect(files).toHaveLength(IMAGE_SIZE_LADDER.length * 5)
    expect(new Set(files).size).toBe(files.length)
    expect(files).toContain(signed(2048, 'png'))
    expect(files).toContain(signed(128, 'webp'))
    expect(files).toContain(signed(128, 'webp', 60))
    expect(files).toContain(signed(128, 'jpeg', 60))
    expect(files.some((f) => f.includes('?') || f.endsWith('-q60.png') || f.includes('-q85'))).toBe(false)
    const sizes = files.map((f) => Number(/\/(\d+)(?:-q\d+)?\.[a-z]+$/.exec(f)![1]))
    expect(sizes.every((s) => (IMAGE_SIZE_LADDER as readonly number[]).includes(s))).toBe(true)
  })
  it('supports prefix mode', async () => {
    const fetch = vi.fn(async (..._args: Parameters<typeof globalThis.fetch>) => ok())
    await new CloudflarePurger({ zoneId: 'z', apiToken: 't', publicUrl: 'https://blueyvatar.com', mode: 'prefix', fetch }).purge('did:plc:a', ['bafya'])
    expect(JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string)).toEqual({ prefixes: ['blueyvatar.com/img/did%3Aplc%3Aa/bafya/'] })
  })
  it('retries, then logs and reports false without throwing', async () => {
    const fetch = vi.fn(async () => new Response('no', { status: 500 }))
    const log = { info: vi.fn(), error: vi.fn() }
    const ok = await new CloudflarePurger({ zoneId: 'z', apiToken: 't', publicUrl: 'https://x.test', signingSecret: 's', retries: 3, retryDelayMs: 1, fetch, log }).purge('did:plc:a', ['bafya'])
    expect(ok).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(3) // 75 URLs fit one request
    expect(log.error).toHaveBeenCalledOnce()
  })
})

