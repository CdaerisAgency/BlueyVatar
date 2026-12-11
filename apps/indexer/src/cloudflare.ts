import { purgeCloudflareCache, imagePrefixes, cloudflareConfigFromEnv } from '@blueyvatar/core/cache-purge'
import { ladderPaths } from '@blueyvatar/core/sign'
import { log } from './obs.js'

/**
 * Purges cached `/img` URLs from Cloudflare (spec sections 9 and 14.1). Sending and batching live in core.
 *
 * Plan limits, from https://developers.cloudflare.com/cache/how-to/purge-cache/ (checked 2026-11-03):
 * the Free plan supports purge by single-file URL, hostname, tag, prefix, and everything, with at
 * most 100 operations per request. Single-file purge allows 800 URLs per second, while hostname,
 * tag, prefix, and purge-everything share 5 requests per minute. Endpoint and body:
 * https://developers.cloudflare.com/api/resources/cache/methods/purge/
 *
 * Default mode "files" purges every public-scope URL that can exist per CID: the size ladder, all
 * formats, and each allowed quality for JPEG and WebP (75 URLs), signed with IMG_SIGNING_SECRET.
 * `/img` serves only those canonical paths and redirects anything else (off-ladder size, other
 * quality, query string) to one of them, so the set is complete for public avatars. LIMITATION:
 * restricted avatars use per-caller scoped URLs that are not listed here. Mode "prefix" purges
 * `host/img/{did}/{cid}/` in one operation and covers every variant, at the cost of the 5 per
 * minute limit.
 */
interface PurgeLogger { info(msg: string, meta?: unknown): void; error(msg: string, meta?: unknown): void }
type PurgeMode = 'files' | 'prefix'

interface CloudflarePurgerOptions {
  zoneId: string
  apiToken: string
  /** Public origin of the delivery API, such as https://blueyvatar.com. */
  publicUrl: string
  /** Delivery's IMG_SIGNING_SECRET, needed to build the ladder URLs in "files" mode. */
  signingSecret?: string
  mode?: PurgeMode
  retries?: number
  retryDelayMs?: number
  fetch?: typeof fetch
  log?: PurgeLogger
}

export class CloudflarePurger {
  constructor(private o: CloudflarePurgerOptions) {}

  /** Purges every cached variant of the given CIDs. Failures are retried, then logged. Never throws. */
  async purge(did: string, cids: string[]): Promise<void> {
    const base = this.o.publicUrl.replace(/\/$/, '')
    const prefix = this.o.mode === 'prefix'
    await purgeCloudflareCache({
      zoneId: this.o.zoneId,
      apiToken: this.o.apiToken,
      kind: prefix ? 'prefixes' : 'files',
      items: prefix
        ? imagePrefixes(base, did, cids)
        : cids.flatMap((cid) => ladderPaths(this.o.signingSecret ?? '', did, cid).map((p) => base + p)),
      attempts: this.o.retries ?? 3,
      retryDelayMs: this.o.retryDelayMs,
      fetch: this.o.fetch,
      log: this.o.log ?? log,
      context: { did },
    })
  }
}

/** Returns a purge hook, or a no-op logger when CF_ZONE_ID, CF_API_TOKEN, or PUBLIC_DELIVERY_URL is unset. */
export function purgerFromEnv(env = process.env): (did: string, cids: string[]) => Promise<void> {
  const cfg = cloudflareConfigFromEnv(env)
  const mode: PurgeMode = env.CF_PURGE_MODE === 'prefix' ? 'prefix' : 'files'
  const signingSecret = env.IMG_SIGNING_SECRET
  if (!cfg || (mode === 'files' && !signingSecret)) {
    log.warn('CF_ZONE_ID, CF_API_TOKEN, PUBLIC_DELIVERY_URL, or IMG_SIGNING_SECRET (files mode) is not set; Cloudflare purges are logged only')
    return async (did, cids) => log.info('purge (no-op)', { did, cids })
  }
  const purger = new CloudflarePurger({ zoneId: cfg.zoneId, apiToken: cfg.apiToken, publicUrl: cfg.origin, signingSecret, mode })
  return (did, cids) => purger.purge(did, cids)
}
