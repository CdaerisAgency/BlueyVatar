import { purgeImagePrefixes } from '../cache-purge'

export type Purge = (did: string, cids: string[]) => Promise<boolean>

/**
 * Purges cached `/img/{did}/{cid}/` prefixes from Cloudflare, the same mode the ops CLI uses. Returns false when
 * the settings are missing or the call failed, so the admin page can say the cache purge still needs doing. Never throws.
 */
export function purgerFromEnv(env: Record<string, string | undefined> = process.env, doFetch: typeof fetch = fetch): Purge {
  return (did, cids) => purgeImagePrefixes(did, cids, env, doFetch)
}
