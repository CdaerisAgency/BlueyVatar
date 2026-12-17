import { discardBody, fetchFollowingRedirects, readCapped } from '@blueyvatar/core/untrusted-fetch'
import { didDoc, pdsFromDidDoc, untrustedFetch } from '../did-doc'

const MAX_BYTES = 12 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export type ReviewBlob = { bytes: Uint8Array; type: string }

/**
 * Fetches an image from the account's own PDS (com.atproto.sync.getBlob) for the reviewer. Used because blocked images are no
 * longer served by delivery. Returns null on any failure, an unexpected type, or a body over the size cap. Never throws.
 */
export async function fetchReviewBlob(did: string, cid: string, doFetch: typeof fetch = untrustedFetch): Promise<ReviewBlob | null> {
  try {
    const pds = pdsFromDidDoc(await didDoc(did, doFetch))
    if (!pds) return null
    // The Bluesky PDS answers getBlob with a 307 to its blob store; safe redirects are followed.
    const res = await fetchFollowingRedirects(doFetch, `${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`, { signal: AbortSignal.timeout(15000) })
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (!res.ok || !IMAGE_TYPES.has(type)) {
      discardBody(res)
      return null
    }
    const bytes = await readCapped(res, MAX_BYTES)
    return { bytes, type }
  } catch {
    // Documented above: any failure reads as no blob.
    return null
  }
}
