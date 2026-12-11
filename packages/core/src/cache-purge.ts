import { setTimeout as delay } from 'node:timers/promises'
import { ladderPaths } from './sign.js'

/**
 * Cloudflare cache purge shared by the indexer and web. Endpoint and limits:
 * https://developers.cloudflare.com/api/resources/cache/methods/purge/ (at most 100 file URLs and 30 prefixes per request).
 * Purging never throws: a cache failure must not fail the operation that triggered it.
 */
export type PurgeKind = 'files' | 'prefixes'

const BATCH: Record<PurgeKind, number> = { files: 100, prefixes: 30 }

export type PurgeLog = { error(msg: string, meta?: unknown): void }

export type PurgeOptions = {
  zoneId: string
  apiToken: string
  kind: PurgeKind
  /** Full URLs for 'files', host/path prefixes for 'prefixes'. */
  items: readonly string[]
  /** Attempts per request, default 1. */
  attempts?: number
  /** Wait before retry n is retryDelayMs * n, default 1000. */
  retryDelayMs?: number
  fetch?: typeof fetch
  log?: PurgeLog
  /** Extra fields for the failure log, such as the account DID. */
  context?: Record<string, unknown>
}

/** Purges every item in batches. Resolves true when every request succeeded; an empty list is a success. */
export async function purgeCloudflareCache(o: PurgeOptions): Promise<boolean> {
  const batch = BATCH[o.kind]
  let ok = true
  for (let i = 0; i < o.items.length; i += batch) {
    if (!(await send(o, o.items.slice(i, i + batch)))) ok = false
  }
  return ok
}

async function send(o: PurgeOptions, items: readonly string[]): Promise<boolean> {
  const doFetch = o.fetch ?? fetch
  const attempts = o.attempts ?? 1
  let error = 'unknown'
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await delay((o.retryDelayMs ?? 1000) * (attempt - 1))
    try {
      const res = await doFetch(`https://api.cloudflare.com/client/v4/zones/${o.zoneId}/purge_cache`, {
        method: 'POST',
        headers: { authorization: `Bearer ${o.apiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ [o.kind]: items }),
      })
      if (res.ok) return true
      error = `status ${res.status}`
    } catch (err) {
      error = err instanceof Error ? err.name : 'unknown'
    }
  }
  ;(o.log ?? console).error('cloudflare purge failed', { ...o.context, kind: o.kind, error })
  return false
}

/** Prefix for every cached variant of one CID: `host/img/{did}/{cid}/`, without a scheme. */
export function imagePrefixes(origin: string, did: string, cids: readonly string[]): string[] {
  const host = origin.trim().replace(/\/$/, '').replace(/^https?:\/\//, '')
  return cids.map((cid) => `${host}/img/${encodeURIComponent(did)}/${cid}/`)
}

/** Every public `/img` URL for each CID: the size ladder, all formats, and each allowed quality, signed with the delivery secret. */
export function imageFiles(origin: string, signingSecret: string, did: string, cids: readonly string[]): string[] {
  const base = origin.replace(/\/$/, '')
  return cids.flatMap((cid) => ladderPaths(signingSecret, did, cid).map((p) => base + p))
}

export type CloudflareConfig = { zoneId: string; apiToken: string; origin: string }

/** Zone, token, and public delivery origin, or null when any is unset. */
export function cloudflareConfigFromEnv(env: Record<string, string | undefined>): CloudflareConfig | null {
  const zoneId = env.CF_ZONE_ID?.trim()
  const apiToken = env.CF_API_TOKEN?.trim()
  const origin = env.PUBLIC_DELIVERY_URL?.trim() || env.DELIVERY_URL?.trim()
  if (!zoneId || !apiToken || !origin) return null
  return { zoneId, apiToken, origin }
}
