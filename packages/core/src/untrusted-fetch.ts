/**
 * Requests to a host that user data names, such as the PDS endpoint in a DID document.
 * `guardedFetch` connects only to public addresses and never follows a redirect.
 * `readCapped` stops reading once a body passes its byte cap.
 */
import { request } from 'node:https'
import { Readable } from 'node:stream'
import { guardedLookup, type Resolver } from './verification/safe-fetch.js'
import { parseSafeHttpsUrl } from './verification/safe-url.js'

/**
 * Largest blob read from a PDS: 5 MiB, the reference PDS default `blobUploadLimit` and the
 * `maxSize` of com.blueyvatar.image. The Bluesky and Tangled avatar limits are lower.
 */
export const PDS_BLOB_MAX_BYTES = 5 * 1024 * 1024

/**
 * Largest JSON body read from a PDS. A record is at most 1 MiB as CBOR (`MAX_CBOR_RECORD_SIZE`
 * in indigo's atproto/data package); the JSON form is larger because bytes become base64.
 */
export const PDS_JSON_MAX_BYTES = 2 * 1024 * 1024

export class UntrustedFetchError extends Error {}

export class BodyTooLargeError extends UntrustedFetchError {
  constructor(public maxBytes: number) {
    super(`Response body is over ${maxBytes} bytes.`)
  }
}

/** Statuses whose Response must have a null body. */
const NULL_BODY = new Set([101, 103, 204, 205, 304])

/**
 * A fetch for GET requests to untrusted hosts. Only public https URLs pass, every connection is
 * address-checked at connect time (no DNS rebinding), and a 3xx comes back as is, never followed.
 * The body streams, so pair it with `readCapped`. Request headers and methods from `init` are ignored.
 */
export function guardedFetch(o: { resolver?: Resolver } = {}): typeof globalThis.fetch {
  const lookup = guardedLookup(o.resolver)
  const f = (input: string | URL, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      const url = parseSafeHttpsUrl(String(input))
      if (!url) return reject(new UntrustedFetchError('Only public https addresses can be fetched.'))
      const req = request(
        url,
        {
          method: 'GET',
          headers: { 'user-agent': 'blueyvatar/1.0 (+https://blueyvatar.com)' },
          lookup: lookup as never,
          signal: init.signal ?? undefined,
        },
        (res) => {
          const status = res.statusCode ?? 0
          const headers = new Headers()
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined) continue
            for (const x of Array.isArray(v) ? v : [v]) headers.append(k, x)
          }
          try {
            if (NULL_BODY.has(status)) {
              res.resume()
              resolve(new Response(null, { status, headers }))
            } else {
              resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers }))
            }
          } catch (err) {
            res.destroy()
            reject(err)
          }
        },
      )
      req.on('error', reject)
      req.end()
    })
  return f as typeof globalThis.fetch
}

/**
 * Releases a body that will not be read. Not awaited: cancelling one branch of a teed body
 * (Response.clone) settles only when the other branch is cancelled too.
 */
export function discardBody(res: Response): void {
  res.body?.cancel().catch(() => {})
}

/** Redirects `fetchFollowingRedirects` takes. The Bluesky PDS needs one: getBlob answers 307 to its blob store. */
export const MAX_REDIRECTS = 3
const REDIRECT = new Set([301, 302, 303, 307, 308])

/**
 * GET that follows up to `maxRedirects` redirects. Each hop goes through `f`, so with `guardedFetch` every hop is a
 * public https URL reached at a public address. A Location that is not a public https URL is never requested: that
 * redirect comes back as is, like one past the limit, and the caller treats it as an error. Use it only for reads
 * whose answer is checked on arrival (a blob against its CID); records and describeRepo never follow a redirect.
 */
export async function fetchFollowingRedirects(f: typeof globalThis.fetch, url: string | URL, init: RequestInit = {}, maxRedirects = MAX_REDIRECTS): Promise<Response> {
  let current = new URL(url)
  for (let hop = 0; ; hop++) {
    const res = await f(current, { ...init, redirect: 'manual' })
    const location = res.headers.get('location')
    if (!REDIRECT.has(res.status) || !location || hop === maxRedirects) return res
    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      return res
    }
    if (!parseSafeHttpsUrl(next.href)) return res
    discardBody(res)
    current = next
  }
}

/** Reads a body of at most `maxBytes`. Past the cap the stream is cancelled and BodyTooLargeError is thrown. */
export async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (Number(res.headers.get('content-length')) > maxBytes) {
    discardBody(res)
    throw new BodyTooLargeError(maxBytes)
  }
  if (!res.body) return new Uint8Array(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      reader.cancel().catch(() => {})
      throw new BodyTooLargeError(maxBytes)
    }
    chunks.push(value)
  }
  if (chunks.length === 1) return chunks[0]!
  const out = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/** `readCapped`, then JSON.parse of the UTF-8 text. */
export async function readJsonCapped(res: Response, maxBytes: number): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readCapped(res, maxBytes)))
}
