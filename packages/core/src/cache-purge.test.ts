import { describe, expect, it, vi } from 'vitest'
import { cloudflareConfigFromEnv, imagePrefixes, purgeCloudflareCache } from './cache-purge.js'

describe('purgeCloudflareCache', () => {
  it('sends at most 100 file URLs and 30 prefixes per request', async () => {
    const fetch = vi.fn(async (..._args: Parameters<typeof globalThis.fetch>) => new Response('{}', { status: 200 }))
    const files = Array.from({ length: 101 }, (_, i) => `https://x.test/${i}`)
    const prefixes = Array.from({ length: 31 }, (_, i) => `x.test/img/${i}/`)
    expect(await purgeCloudflareCache({ zoneId: 'z', apiToken: 't', kind: 'files', items: files, fetch })).toBe(true)
    expect(await purgeCloudflareCache({ zoneId: 'z', apiToken: 't', kind: 'prefixes', items: prefixes, fetch })).toBe(true)
    const sent = fetch.mock.calls.map((c) => {
      const [key, items] = Object.entries(JSON.parse((c[1] as RequestInit).body as string))[0] as [string, string[]]
      return [key, items.length]
    })
    expect(sent).toEqual([['files', 100], ['files', 1], ['prefixes', 30], ['prefixes', 1]])
  })

  it('retries a failing request, then resolves false without throwing', async () => {
    const fetch = vi.fn(async () => new Response('no', { status: 500 }))
    const log = { error: vi.fn() }
    const result = await purgeCloudflareCache({ zoneId: 'z', apiToken: 't', kind: 'prefixes', items: ['x/'], attempts: 3, retryDelayMs: 1, fetch, log })
    expect(result).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(log.error).toHaveBeenCalledOnce()
  })
})

describe('imagePrefixes and cloudflareConfigFromEnv', () => {
  it('strips the scheme and trailing slash and encodes the DID', () => {
    expect(imagePrefixes('https://img.example.com/', 'did:plc:a', ['c1'])).toEqual(['img.example.com/img/did%3Aplc%3Aa/c1/'])
  })

  it('falls back to DELIVERY_URL and returns null when a required setting is missing', () => {
    expect(cloudflareConfigFromEnv({ CF_ZONE_ID: 'z', CF_API_TOKEN: 't', DELIVERY_URL: 'https://d.test' })).toEqual({ zoneId: 'z', apiToken: 't', origin: 'https://d.test' })
    expect(cloudflareConfigFromEnv({ CF_ZONE_ID: 'z', CF_API_TOKEN: 't' })).toBeNull()
  })
})
