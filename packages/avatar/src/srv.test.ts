import { describe, expect, it, vi } from 'vitest'
import {
  MIN_CACHE_TTL_MS,
  createSrvDiscovery,
  emailDomain,
  isPublicAddress,
  pickWeighted,
  sanitizeHostname,
  type SrvRecord,
  type SrvResolver,
} from './srv.js'
import { DEFAULT_BASE_URL } from './index.js'

const DAY = MIN_CACHE_TTL_MS

function dnsError(code: string): Error {
  return Object.assign(new Error(code), { code })
}

interface FakeZone {
  srv?: Record<string, SrvRecord[] | Error>
  a?: Record<string, string[] | Error>
  aaaa?: Record<string, string[] | Error>
}

function fakeResolver(zone: FakeZone) {
  const calls: string[] = []
  const lookup = <T>(table: Record<string, T | Error> | undefined, name: string, tag: string): Promise<T> => {
    calls.push(`${tag} ${name}`)
    const v = table?.[name]
    if (v === undefined) return Promise.reject(dnsError('ENODATA'))
    if (v instanceof Error) return Promise.reject(v)
    return Promise.resolve(v)
  }
  const resolver: SrvResolver = {
    resolveSrv: (n) => lookup(zone.srv, n, 'SRV'),
    resolve4: (n) => lookup(zone.a, n, 'A'),
    resolve6: (n) => lookup(zone.aaaa, n, 'AAAA'),
  }
  return { resolver, calls }
}

const srv = (name: string, priority = 10, weight = 10, port = 443): SrvRecord => ({ name, port, priority, weight })

describe('sanitizeHostname', () => {
  it('lower-cases and strips one trailing dot', () => {
    expect(sanitizeHostname('Avatars.Example.NET.')).toBe('avatars.example.net')
  })
  it.each([
    ['.', 'root target (service not offered)'],
    ['', 'empty'],
    ['localhost', 'single label'],
    ['a..b.com', 'empty label'],
    ['-a.example.com', 'leading hyphen'],
    ['a_b.example.com', 'underscore'],
    ['exa mple.com', 'space'],
    ['evil.com/path', 'slash'],
    ['user@evil.com', 'at sign'],
    ['evil.com:8080', 'colon'],
    ['127.0.0.1', 'IPv4 literal'],
    ['1.2.3.4.', 'IPv4 literal with dot'],
    ['host.onion', 'reserved TLD'],
    ['printer.local', 'reserved TLD'],
    ['x.arpa', 'reserved TLD'],
    ['a'.repeat(64) + '.com', 'label too long'],
    [`${'a.'.repeat(130)}com`, 'name too long'],
  ])('rejects %j (%s)', (input) => {
    expect(sanitizeHostname(input)).toBeNull()
  })
})

describe('isPublicAddress', () => {
  it.each([
    '8.8.8.8',
    '93.184.216.34',
    '172.32.0.1',
    '100.63.255.255',
    '2606:4700:4700::1111',
    '2a00:1450:4001::1',
    '::ffff:8.8.8.8',
  ])('accepts %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(true)
  })

  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '100.64.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '198.18.0.1',
    '198.51.100.7',
    '203.0.113.9',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    'fc00::1',
    'fd12:3456::1',
    'fec0::1',
    '4000::1',
    '64:ff9b::808:808',
    '2002:808:808::1',
    '::808:808',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    'fd00:ec2::254',
    'not-an-ip',
    '',
    '1.2.3',
    '999.1.1.1',
  ])('rejects %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false)
  })
})

describe('pickWeighted (RFC 2782)', () => {
  const group = [
    { id: 'a', weight: 10 },
    { id: 'b', weight: 30 },
    { id: 'c', weight: 60 },
  ]

  it('maps the random value onto the cumulative weights', () => {
    // total 100, r = floor(random * 101): 0..100
    expect(pickWeighted(group, () => 0)?.id).toBe('a')
    expect(pickWeighted(group, () => 10 / 101)?.id).toBe('a') // r = 10
    expect(pickWeighted(group, () => 11 / 101)?.id).toBe('b') // r = 11
    expect(pickWeighted(group, () => 40 / 101)?.id).toBe('b') // r = 40
    expect(pickWeighted(group, () => 41 / 101)?.id).toBe('c') // r = 41
    expect(pickWeighted(group, () => 0.999999)?.id).toBe('c')
  })

  it('follows the weights over many seeded draws', () => {
    let seed = 12345
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 }
    const n = 20000
    for (let i = 0; i < n; i++) counts[pickWeighted(group, rand)!.id]!++
    expect(counts.a! / n).toBeGreaterThan(0.08)
    expect(counts.a! / n).toBeLessThan(0.12)
    expect(counts.b! / n).toBeGreaterThan(0.27)
    expect(counts.b! / n).toBeLessThan(0.33)
    expect(counts.c! / n).toBeGreaterThan(0.57)
    expect(counts.c! / n).toBeLessThan(0.63)
  })

  it('puts weight-0 entries first and picks them only at the very bottom of the range', () => {
    const mixed = [
      { id: 'heavy', weight: 5 },
      { id: 'zero', weight: 0 },
    ]
    expect(pickWeighted(mixed, () => 0)?.id).toBe('zero')
    expect(pickWeighted(mixed, () => 0.5)?.id).toBe('heavy')
  })

  it('picks any member when all weights are 0 and handles empty input', () => {
    const zeros = [
      { id: 'x', weight: 0 },
      { id: 'y', weight: 0 },
    ]
    expect(pickWeighted(zeros, () => 0.9)?.id).toBeDefined()
    expect(pickWeighted([], () => 0.5)).toBeUndefined()
  })
})

describe('createSrvDiscovery', () => {
  const publicA = { 'avatars.example.net': ['93.184.216.34'], 'b.example.net': ['93.184.216.35'], 'c.example.net': ['93.184.216.36'] }

  it('falls back to the BlueyVatar origin when there is no record', async () => {
    const { resolver } = fakeResolver({})
    const d = createSrvDiscovery({ resolver })
    expect(await d.discover('example.com')).toEqual({ baseUrl: DEFAULT_BASE_URL, source: 'fallback' })
  })

  it('honors a custom fallback origin and strips trailing slashes', async () => {
    const { resolver } = fakeResolver({})
    const d = createSrvDiscovery({ resolver, fallbackBaseUrl: 'https://img.example.org///' })
    expect((await d.discover('example.com')).baseUrl).toBe('https://img.example.org')
  })

  it('falls back on resolver errors without throwing', async () => {
    const { resolver } = fakeResolver({ srv: { '_avatars-sec._tcp.example.com': dnsError('ESERVFAIL') } })
    const d = createSrvDiscovery({ resolver })
    expect((await d.discover('example.com')).source).toBe('fallback')
  })

  it('falls back on a DNS timeout', async () => {
    const resolver: SrvResolver = {
      resolveSrv: () => new Promise(() => {}),
      resolve4: () => Promise.resolve([]),
      resolve6: () => Promise.resolve([]),
    }
    const d = createSrvDiscovery({ resolver, timeoutMs: 10 })
    expect((await d.discover('example.com')).source).toBe('fallback')
  })

  it('returns an https origin from the secure record and omits port 443', async () => {
    const { resolver } = fakeResolver({
      srv: { '_avatars-sec._tcp.example.com': [srv('Avatars.Example.NET.')] },
      a: publicA,
    })
    const r = await createSrvDiscovery({ resolver }).discover('Example.COM')
    expect(r.source).toBe('srv')
    expect(r.baseUrl).toBe('https://avatars.example.net')
    expect(r.server).toMatchObject({ host: 'avatars.example.net', port: 443, secure: true, addresses: ['93.184.216.34'] })
  })

  it('keeps a non-default port in the origin', async () => {
    const { resolver } = fakeResolver({
      srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net', 10, 10, 8443)] },
      a: publicA,
    })
    expect((await createSrvDiscovery({ resolver }).discover('example.com')).baseUrl).toBe('https://avatars.example.net:8443')
  })

  it('prefers _avatars-sec over _avatars and does not query the plain name when sec works', async () => {
    const { resolver, calls } = fakeResolver({
      srv: {
        '_avatars-sec._tcp.example.com': [srv('avatars.example.net')],
        '_avatars._tcp.example.com': [srv('b.example.net', 0, 10, 80)],
      },
      a: publicA,
    })
    const r = await createSrvDiscovery({ resolver }).discover('example.com')
    expect(r.baseUrl).toBe('https://avatars.example.net')
    expect(calls).not.toContain('SRV _avatars._tcp.example.com')
  })

  it('uses _avatars over plain HTTP when no secure record exists, omitting port 80', async () => {
    const { resolver } = fakeResolver({
      srv: { '_avatars._tcp.example.com': [srv('b.example.net', 10, 10, 80)] },
      a: publicA,
    })
    const r = await createSrvDiscovery({ resolver }).discover('example.com')
    expect(r.baseUrl).toBe('http://b.example.net')
    expect(r.server?.secure).toBe(false)
  })

  it('skips the plain name when allowInsecure is false', async () => {
    const { resolver, calls } = fakeResolver({
      srv: { '_avatars._tcp.example.com': [srv('b.example.net')] },
      a: publicA,
    })
    const r = await createSrvDiscovery({ resolver, allowInsecure: false }).discover('example.com')
    expect(r.source).toBe('fallback')
    expect(calls).not.toContain('SRV _avatars._tcp.example.com')
  })

  describe('priority', () => {
    it('uses only the lowest priority number, whatever the weights', async () => {
      const { resolver } = fakeResolver({
        srv: {
          '_avatars-sec._tcp.example.com': [
            srv('avatars.example.net', 20, 1000),
            srv('b.example.net', 10, 1),
            srv('c.example.net', 30, 1000),
          ],
        },
        a: publicA,
      })
      for (const random of [() => 0, () => 0.5, () => 0.999]) {
        const r = await createSrvDiscovery({ resolver, random }).discover('example.com')
        expect(r.server?.host).toBe('b.example.net')
      }
    })

    it('does not fall to a lower-priority set when the top set is unusable', async () => {
      const { resolver } = fakeResolver({
        srv: {
          '_avatars-sec._tcp.example.com': [srv('b.example.net', 5), srv('avatars.example.net', 10)],
        },
        a: { 'b.example.net': ['10.0.0.5'], 'avatars.example.net': ['93.184.216.34'] },
      })
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).source).toBe('fallback')
    })

    it('chooses among the top set by weight using the injected random', async () => {
      const { resolver } = fakeResolver({
        srv: {
          '_avatars-sec._tcp.example.com': [srv('avatars.example.net', 10, 25), srv('b.example.net', 10, 75), srv('c.example.net', 20, 100)],
        },
        a: publicA,
      })
      const low = await createSrvDiscovery({ resolver, random: () => 0.1 }).discover('example.com')
      const high = await createSrvDiscovery({ resolver, random: () => 0.9 }).discover('example.com')
      expect(low.server?.host).toBe('avatars.example.net')
      expect(high.server?.host).toBe('b.example.net')
    })

    it('re-draws from the cached set on every call', async () => {
      const { resolver } = fakeResolver({
        srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net', 10, 50), srv('b.example.net', 10, 50)] },
        a: publicA,
      })
      const values = [0.1, 0.9]
      let i = 0
      const d = createSrvDiscovery({ resolver, random: () => values[i++ % 2]! })
      const first = await d.discover('example.com')
      const second = await d.discover('example.com')
      expect(first.server?.host).toBe('avatars.example.net')
      expect(second.server?.host).toBe('b.example.net')
    })
  })

  describe('sanitization and SSRF', () => {
    it('drops invalid hostnames, bad ports, and the root target', async () => {
      const { resolver } = fakeResolver({
        srv: {
          '_avatars-sec._tcp.example.com': [
            srv('.', 1),
            srv('127.0.0.1', 1),
            srv('evil.com/x', 1),
            srv('printer.local', 1),
            { name: 'avatars.example.net', port: 0, priority: 1, weight: 1 },
            { name: 'avatars.example.net', port: 70000, priority: 1, weight: 1 },
            { name: 'avatars.example.net', port: 1.5, priority: 1, weight: 1 },
            srv('b.example.net', 5),
          ],
        },
        a: publicA,
      })
      const r = await createSrvDiscovery({ resolver }).discover('example.com')
      // Every priority-1 record was invalid, so the surviving set is the priority-5 record.
      expect(r.server?.host).toBe('b.example.net')
    })

    it.each([
      ['loopback', '127.0.0.1'],
      ['private', '192.168.0.10'],
      ['link-local metadata', '169.254.169.254'],
      ['CGNAT', '100.64.1.1'],
    ])('rejects a target that resolves to a %s IPv4 address', async (_label, ip) => {
      const { resolver } = fakeResolver({
        srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net')] },
        a: { 'avatars.example.net': [ip] },
      })
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).source).toBe('fallback')
    })

    it('rejects non-public IPv6 answers', async () => {
      const { resolver } = fakeResolver({
        srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net')] },
        aaaa: { 'avatars.example.net': ['::1'] },
      })
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).source).toBe('fallback')
    })

    it('rejects a host when any one of its addresses is non-public', async () => {
      const { resolver } = fakeResolver({
        srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net')] },
        a: { 'avatars.example.net': ['93.184.216.34', '10.0.0.1'] },
      })
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).source).toBe('fallback')
    })

    it('rejects a host with no address records', async () => {
      const { resolver } = fakeResolver({ srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net')] } })
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).source).toBe('fallback')
    })

    it('drops an unsafe member and still uses the safe members of the same set', async () => {
      const { resolver } = fakeResolver({
        srv: { '_avatars-sec._tcp.example.com': [srv('b.example.net', 10, 99), srv('avatars.example.net', 10, 1)] },
        a: { 'b.example.net': ['127.0.0.1'], 'avatars.example.net': ['93.184.216.34'] },
      })
      const r = await createSrvDiscovery({ resolver, random: () => 0 }).discover('example.com')
      expect(r.server?.host).toBe('avatars.example.net')
    })

    it('tries the plain name when every secure target is unsafe', async () => {
      const { resolver } = fakeResolver({
        srv: {
          '_avatars-sec._tcp.example.com': [srv('b.example.net')],
          '_avatars._tcp.example.com': [srv('avatars.example.net', 10, 10, 80)],
        },
        a: { 'b.example.net': ['127.0.0.1'], 'avatars.example.net': ['93.184.216.34'] },
      })
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).baseUrl).toBe('http://avatars.example.net')
    })

    it.each(['', 'localhost', '127.0.0.1', 'evil.com/path', 'a@b.com', 'foo.local', 'xn--'])(
      'falls back without any DNS query for the unusable domain %j',
      async (domain) => {
        const { resolver, calls } = fakeResolver({})
        expect((await createSrvDiscovery({ resolver }).discover(domain)).source).toBe('fallback')
        expect(calls).toEqual([])
      },
    )

    it('survives malformed resolver output', async () => {
      const resolver: SrvResolver = {
        resolveSrv: async () => [null, 'x', { name: 5 }] as unknown as SrvRecord[],
        resolve4: async () => [],
        resolve6: async () => [],
      }
      expect((await createSrvDiscovery({ resolver }).discover('example.com')).source).toBe('fallback')
    })
  })

  describe('caching', () => {
    function setup(overrides: Parameters<typeof createSrvDiscovery>[0] = {}) {
      const z = fakeResolver({
        srv: { '_avatars-sec._tcp.example.com': [srv('avatars.example.net')] },
        a: publicA,
      })
      let t = 1_000_000
      const d = createSrvDiscovery({ resolver: z.resolver, now: () => t, ...overrides })
      return { d, calls: z.calls, advance: (ms: number) => void (t += ms) }
    }
    const srvCalls = (calls: string[]) => calls.filter((c) => c.startsWith('SRV')).length

    it('does not query again within one day', async () => {
      const { d, calls, advance } = setup()
      await d.discover('example.com')
      advance(DAY - 1)
      const r = await d.discover('example.com')
      expect(r.source).toBe('srv')
      expect(srvCalls(calls)).toBe(1)
    })

    it('queries again after one day', async () => {
      const { d, calls, advance } = setup()
      await d.discover('example.com')
      advance(DAY + 1)
      await d.discover('example.com')
      expect(srvCalls(calls)).toBe(2)
    })

    it('clamps a shorter configured TTL up to one day', async () => {
      const { d, calls, advance } = setup({ cacheTtlMs: 1000 })
      await d.discover('example.com')
      advance(DAY - 1)
      await d.discover('example.com')
      expect(srvCalls(calls)).toBe(1)
    })

    it('keeps a longer configured TTL', async () => {
      const { d, calls, advance } = setup({ cacheTtlMs: 3 * DAY })
      await d.discover('example.com')
      advance(2 * DAY)
      await d.discover('example.com')
      expect(srvCalls(calls)).toBe(1)
    })

    it('shares one cache entry across spellings of the same domain', async () => {
      const { d, calls } = setup()
      await d.discover('Example.com')
      await d.discover('example.com.')
      expect(srvCalls(calls)).toBe(1)
    })

    it('caches a missing record for an hour, then asks again', async () => {
      const z = fakeResolver({})
      let t = 0
      const d = createSrvDiscovery({ resolver: z.resolver, now: () => t })
      await d.discover('example.com')
      const first = z.calls.length
      t += 60 * 60 * 1000 - 1
      await d.discover('example.com')
      expect(z.calls.length).toBe(first)
      t += 2
      await d.discover('example.com')
      expect(z.calls.length).toBeGreaterThan(first)
    })

    it('caches resolver failures for five minutes only', async () => {
      const z = fakeResolver({ srv: { '_avatars-sec._tcp.example.com': dnsError('ESERVFAIL') } })
      let t = 0
      const d = createSrvDiscovery({ resolver: z.resolver, now: () => t })
      await d.discover('example.com')
      await d.discover('example.com')
      expect(z.calls.filter((c) => c.startsWith('SRV'))).toHaveLength(1)
      t += 5 * 60 * 1000 + 1
      await d.discover('example.com')
      expect(z.calls.filter((c) => c.startsWith('SRV'))).toHaveLength(2)
    })

    it('shares one lookup between concurrent callers', async () => {
      const { d, calls } = setup()
      await Promise.all([d.discover('example.com'), d.discover('example.com'), d.discover('example.com')])
      expect(srvCalls(calls)).toBe(1)
    })

    it('clear() empties the cache', async () => {
      const { d, calls } = setup()
      await d.discover('example.com')
      d.clear()
      await d.discover('example.com')
      expect(srvCalls(calls)).toBe(2)
    })
  })
})

describe('emailDomain', () => {
  it('returns the lower-cased part after the last @', () => {
    expect(emailDomain('Ada@Example.COM')).toBe('example.com')
    expect(emailDomain('"a@b"@example.com')).toBe('example.com')
  })
  it('returns null when there is no usable domain', () => {
    expect(emailDomain('nobody')).toBeNull()
    expect(emailDomain('@example.com')).toBeNull()
    expect(emailDomain('ada@')).toBeNull()
  })
})

describe('default resolver', () => {
  it('is not constructed when a resolver is injected (no network in tests)', async () => {
    const spy = vi.fn()
    const resolver: SrvResolver = { resolveSrv: spy.mockRejectedValue(dnsError('ENODATA')), resolve4: spy, resolve6: spy }
    await createSrvDiscovery({ resolver }).discover('example.com')
    expect(spy).toHaveBeenCalled()
  })
})

describe('internationalized domains', () => {
  it('converts a Unicode domain to punycode before the lookup', async () => {
    const { resolver, calls } = fakeResolver({})
    await createSrvDiscovery({ resolver }).discover('b\u00fccher.net')
    expect(calls[0]).toBe('SRV _avatars-sec._tcp.xn--bcher-kva.net')
  })
})
