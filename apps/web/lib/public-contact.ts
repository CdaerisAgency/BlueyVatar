/**
 * Email and phone for the HTML profile page (issue #290). The delivery JSON never carries them, so
 * the page reads the profile record straight from the owner's home server (a public
 * com.atproto.repo.getRecord call) and keeps only the fields the owner switched on. Any failure
 * returns nothing: a page without a contact line is the safe result.
 */
import { privateContactOf, type PublicContact } from '@blueyvatar/core/profile-contact'
import { parseSafeHttpsUrl } from '@blueyvatar/core'
import { discardBody, PDS_JSON_MAX_BYTES, readJsonCapped } from '@blueyvatar/core/untrusted-fetch'
import { didDoc, pdsFromDidDoc, untrustedFetch } from './did-doc'
import { TtlCache } from './host-cache'

/** Five minutes, the window the page's old fetch cache used. Misses are cached too, so a dead PDS is not re-queried per view. */
const CONTACT_TTL_MS = 300_000
const contactCache = new TtlCache<PublicContact | null>(CONTACT_TTL_MS)

export async function loadPrivateContact(did: string, doFetch: typeof fetch = untrustedFetch): Promise<PublicContact | null> {
  const hit = contactCache.get(did)
  if (hit) return hit.value
  const contact = await fetchPrivateContact(did, doFetch)
  contactCache.set(did, contact)
  return contact
}

async function fetchPrivateContact(did: string, doFetch: typeof fetch): Promise<PublicContact | null> {
  try {
    const pds = pdsFromDidDoc(await didDoc(did, doFetch))
    if (!pds) return null
    const url = new URL('/xrpc/com.atproto.repo.getRecord', pds)
    url.searchParams.set('repo', did)
    url.searchParams.set('collection', 'com.blueyvatar.profile')
    url.searchParams.set('rkey', 'self')
    if (!parseSafeHttpsUrl(url.href)) return null
    const res = await doFetch(url, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) {
      discardBody(res)
      return null
    }
    const body = (await readJsonCapped(res, PDS_JSON_MAX_BYTES)) as { value?: { contact?: unknown } }
    const c = privateContactOf(body.value)
    return c.phone || c.email ? c : null
  } catch {
    // PDS unreachable or a malformed record: no contact to show.
    return null
  }
}
