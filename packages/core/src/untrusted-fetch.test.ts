import { describe, expect, it } from 'vitest'
import { BodyTooLargeError, UntrustedFetchError, fetchFollowingRedirects, guardedFetch, readCapped, readJsonCapped } from './untrusted-fetch.js'

const stream = (chunks: number[]) => {
  let i = 0
  return new ReadableStream<Uint8Array>({
    pull(c) {
      const n = chunks[i++]
      if (n === undefined) c.close()
      else c.enqueue(new Uint8Array(n).fill(0x61))
    },
  })
}

describe('readCapped', () => {
  it('reads a body of exactly the cap across chunks', async () => {
    expect((await readCapped(new Response(stream([3, 4, 3])), 10)).byteLength).toBe(10)
  })
  it('rejects one byte over the cap and cancels the stream', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(6)) }, cancel() { cancelled = true } })
    await expect(readCapped(new Response(body), 11)).rejects.toBeInstanceOf(BodyTooLargeError)
    expect(cancelled).toBe(true)
  })
  it('rejects a declared length over the cap before reading', async () => {
    let pulls = 0
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulls++; c.enqueue(new Uint8Array(1)); c.close() } })
    const res = new Response(body, { headers: { 'content-length': '11' } })
    await expect(readCapped(res, 10)).rejects.toBeInstanceOf(BodyTooLargeError)
    expect(pulls).toBeLessThanOrEqual(1)
  })
  it('returns an empty array for no body', async () => {
    expect((await readCapped(new Response(null, { status: 204 }), 10)).byteLength).toBe(0)
  })
  it('parses JSON within the cap', async () => {
    expect(await readJsonCapped(Response.json({ a: 1 }), 100)).toEqual({ a: 1 })
  })
})

describe('guardedFetch', () => {
  const noDns = (_h: string, cb: (err: Error | null, a: { address: string; family: number }[]) => void) => cb(new Error('no lookup expected'), [])
  it.each(['http://pds.test/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://pds.internal/', 'https://pds.test:444/', 'https://u:p@pds.test/'])(
    'refuses %s before any lookup', async (url) => {
      let lookups = 0
      const f = guardedFetch({ resolver: (h, cb) => { lookups++; noDns(h, cb) } })
      await expect(f(url)).rejects.toBeInstanceOf(UntrustedFetchError)
      expect(lookups).toBe(0)
    })
  it.each(['10.1.2.3', '169.254.169.254', '127.0.0.1', '::1', 'fd00::1'])('refuses a host that resolves to %s', async (address) => {
    const f = guardedFetch({ resolver: (_h, cb) => cb(null, [{ address, family: address.includes(':') ? 6 : 4 }]) })
    await expect(f('https://pds.example.com/xrpc/x')).rejects.toThrow(/private/)
  })
})

describe('fetchFollowingRedirects', () => {
  const hops = (...responses: Response[]) => {
    const urls: string[] = []
    let i = 0
    const f = (async (url: URL, init?: RequestInit) => {
      urls.push(`${url} ${init?.redirect}`)
      return responses[Math.min(i++, responses.length - 1)]!
    }) as unknown as typeof fetch
    return { f, urls }
  }
  const to = (location: string, status = 307) => new Response(null, { status, headers: { location } })

  it('follows a redirect to a public https URL, relative ones too, asking every hop not to follow by itself', async () => {
    const { f, urls } = hops(to('https://blobs.example.net/a'), to('/b', 302), new Response('ok'))
    expect(await (await fetchFollowingRedirects(f, 'https://pds.example.com/x')).text()).toBe('ok')
    expect(urls).toEqual(['https://pds.example.com/x manual', 'https://blobs.example.net/a manual', 'https://blobs.example.net/b manual'])
  })
  it.each(['http://blobs.example.net/a', 'https://127.0.0.1/a', 'https://localhost/a', 'https://pds.internal/a', 'https://u:p@blobs.example.net/a'])('returns the redirect to %s unfollowed', async (location) => {
    const { f, urls } = hops(to(location), new Response('never'))
    expect((await fetchFollowingRedirects(f, 'https://pds.example.com/x')).status).toBe(307)
    expect(urls).toHaveLength(1)
  })
  it('returns the redirect past the limit', async () => {
    const { f, urls } = hops(to('https://blobs.example.net/a'))
    expect((await fetchFollowingRedirects(f, 'https://pds.example.com/x', {}, 2)).status).toBe(307)
    expect(urls).toHaveLength(3)
  })
})
