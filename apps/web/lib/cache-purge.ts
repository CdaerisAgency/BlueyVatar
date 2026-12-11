import { cloudflareConfigFromEnv, imagePrefixes, purgeCloudflareCache } from '@blueyvatar/core/cache-purge'

/** Purges cached images for one account; resolves false when not configured or refused. Admin case actions take one. */
export type Purge = (did: string, cids: string[]) => Promise<boolean>

/**
 * Purges cached `/img/{did}/{cid}/` prefixes from Cloudflare after an account's data is deleted (issue #140).
 * Same zone and token as the indexer (`CF_ZONE_ID`, `CF_API_TOKEN`). Prefix mode needs no signing secret and covers every
 * variant of a CID. Returns false, without throwing, when it is not configured or Cloudflare refuses, so deletion never fails on a cache.
 */
export async function purgeImagePrefixes(did: string, cids: string[], env: Record<string, string | undefined> = process.env, doFetch: typeof fetch = fetch): Promise<boolean> {
  const cfg = cloudflareConfigFromEnv(env)
  if (!cfg) return false
  return purgeCloudflareCache({
    zoneId: cfg.zoneId,
    apiToken: cfg.apiToken,
    kind: 'prefixes',
    items: imagePrefixes(cfg.origin, did, cids),
    fetch: doFetch,
    context: { did },
  })
}
