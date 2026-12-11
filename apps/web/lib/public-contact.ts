/**
 * Email and phone for the HTML profile page (issue #290). The delivery JSON never carries them, so
 * the page reads the profile record straight from the owner's home server (a public
 * com.atproto.repo.getRecord call) and keeps only the fields the owner switched on. Any failure
 * returns nothing: a page without a contact line is the safe result.
 */
import { privateContactOf, type PublicContact } from '@blueyvatar/core/profile-contact'
import { parseSafeHttpsUrl } from '@blueyvatar/core'
import { PDS_JSON_MAX_BYTES, readJsonCapped } from '@blueyvatar/core/untrusted-fetch'
import { didDoc, pdsFromDidDoc, untrustedFetch } from './admin/blob'

export async function loadPrivateContact(did: string, doFetch: typeof fetch = untrustedFetch): Promise<PublicContact | null> {
  try {
    const pds = pdsFromDidDoc(await didDoc(did, doFetch))
    if (!pds) return null
    const url = new URL('/xrpc/com.atproto.repo.getRecord', pds)
    url.searchParams.set('repo', did)
    url.searchParams.set('collection', 'com.blueyvatar.profile')
    url.searchParams.set('rkey', 'self')
    if (!parseSafeHttpsUrl(url.href)) return null
    const res = await doFetch(url, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const body = (await readJsonCapped(res, PDS_JSON_MAX_BYTES)) as { value?: { contact?: unknown } }
    const c = privateContactOf(body.value)
    return c.phone || c.email ? c : null
  } catch {
    return null
  }
}
