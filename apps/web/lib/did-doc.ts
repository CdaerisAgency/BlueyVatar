import { parseSafeHttpsUrl } from '@blueyvatar/core'
import { discardBody, guardedFetch, PDS_JSON_MAX_BYTES, readJsonCapped } from '@blueyvatar/core/untrusted-fetch'

/** Public https only, connect-time address checks, no redirects. For hosts a DID document or a DID names. */
export const untrustedFetch: typeof fetch = guardedFetch()

/** The atproto PDS endpoint from a DID document, or null. Only public https origins are accepted. */
export function pdsFromDidDoc(doc: unknown): string | null {
  const services = (doc as { service?: { id?: string; type?: string; serviceEndpoint?: unknown }[] } | null)?.service
  const s = services?.find((x) => x.id === '#atproto_pds' || x.type === 'AtprotoPersonalDataServer')
  if (typeof s?.serviceEndpoint !== 'string') return null
  const u = parseSafeHttpsUrl(s.serviceEndpoint)
  return u ? u.origin : null
}

export async function didDoc(did: string, doFetch: typeof fetch): Promise<unknown> {
  const url = did.startsWith('did:web:') ? `https://${decodeURIComponent(did.slice(8).split(':')[0] ?? '')}/.well-known/did.json` : `https://plc.directory/${encodeURIComponent(did)}`
  if (!parseSafeHttpsUrl(url)) return null
  const res = await doFetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) {
    discardBody(res)
    return null
  }
  return readJsonCapped(res, PDS_JSON_MAX_BYTES)
}
