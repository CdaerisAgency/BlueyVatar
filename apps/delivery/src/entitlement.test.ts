import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@blueyvatar/core/settings'
import { checkEntitlement, rateKeyForIp, UnknownKeyCache, type RequestInfo } from './entitlement.js'
import { MemoryLicenseStore, MemoryRateLimiter, type ApiKey, type License, type LicenseStore } from './licenses.js'
import { lic } from './test/harness.js'

const info = (over: Partial<RequestInfo> = {}): RequestInfo => ({
  headerKey: undefined, tokenParam: undefined, origin: undefined, referer: undefined, clientIp: '203.0.113.9', ...over,
})

function countingStore(entries: Array<{ key: ApiKey; license: License }>) {
  const inner = new MemoryLicenseStore(entries)
  const calls: string[] = []
  const licenses: LicenseStore = { findKey: (key) => { calls.push(key); return inner.findKey(key) } }
  return { licenses, calls }
}

describe('rateKeyForIp', () => {
  it('limits an IPv6 client per /64', () => {
    expect(rateKeyForIp('2001:db8::1')).toBe(rateKeyForIp('2001:db8::abcd:1'))
    expect(rateKeyForIp('2001:db8:0:1::1')).not.toBe(rateKeyForIp('2001:db8::1'))
  })

  it('keys the full and compressed forms of one address alike', () => {
    expect(rateKeyForIp('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe(rateKeyForIp('2001:db8::1'))
  })

  it('ignores a zone id', () => {
    expect(rateKeyForIp('fe80::1%eth0')).toBe(rateKeyForIp('fe80::1'))
  })

  it('gives an IPv4-mapped address the IPv4 key, in dotted and hex form', () => {
    expect(rateKeyForIp('::ffff:192.0.2.1')).toBe('192.0.2.1')
    expect(rateKeyForIp('::ffff:c000:201')).toBe('192.0.2.1')
  })

  it('leaves IPv4 addresses as they are', () => {
    expect(rateKeyForIp('192.0.2.1')).toBe('192.0.2.1')
  })
})

describe('unknown API keys', () => {
  it('answers a repeated unknown key from memory, without a second lookup', async () => {
    const { licenses, calls } = countingStore([])
    const limiter = new MemoryRateLimiter()
    const cache = new UnknownKeyCache()
    const req = info({ headerKey: 'sk_bogus' })
    for (let i = 0; i < 2; i++) {
      expect(await checkEntitlement(req, licenses, limiter, DEFAULT_SETTINGS, cache)).toMatchObject({ ok: false, status: 401, code: 'invalid_key' })
    }
    expect(calls).toEqual(['sk_bogus'])
  })

  it('still accepts a real key from a client past the unknown-key cap', async () => {
    const { licenses } = countingStore([lic('sk_real', 'secret', 'lic_real')])
    const limiter = new MemoryRateLimiter()
    const cache = new UnknownKeyCache()
    const clientIp = '203.0.113.50'
    let last
    for (let i = 0; i < 31; i++) {
      last = await checkEntitlement(info({ headerKey: `sk_bogus${i}`, clientIp }), licenses, limiter, DEFAULT_SETTINGS, cache)
    }
    expect(last).toMatchObject({ ok: false, status: 429, code: 'rate_limited' })
    expect(await checkEntitlement(info({ headerKey: 'sk_real', clientIp }), licenses, limiter, DEFAULT_SETTINGS, cache)).toMatchObject({ ok: true })
  })
})
