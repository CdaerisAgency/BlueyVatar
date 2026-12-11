import { describe, expect, it } from 'vitest'
import { BodyTooLargeError, UntrustedFetchError, guardedFetch, readCapped, readJsonCapped } from './untrusted-fetch.js'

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
