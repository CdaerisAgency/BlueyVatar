import { selfLabelHidesAccount } from './label-block.js'
import { IdResolver, MemoryCache } from '@atproto/identity'
import {
  BLUESKY_PROFILE_ADAPTER, LabelView, detectAtprotoAppsForRepo, activeAdapters, getPath, isHandle, ratingFromLabels, readBlobRef, selfLabelValues,
  type Candidate, type ProfileAdapter, type Rating, type SubjectLabel,
} from '@blueyvatar/core'
import { BodyTooLargeError, PDS_BLOB_MAX_BYTES, PDS_JSON_MAX_BYTES, discardBody, fetchFollowingRedirects, guardedFetch, readCapped, readJsonCapped } from '@blueyvatar/core/untrusted-fetch'
import { bytesMatchCid } from './cid.js'
import { imageUri } from './label-block.js'
import { BlobError, ByteLru, NegativeCache, normalizePdsEndpoint, parseMb } from './blob.js'
import type { IndexStore } from './store.js'

export interface Identity {
  did: string
  handle: string | null
  pds: string
}

/** One gallery image that passed the account label and blocklist checks. The caller filters by rating. */
export interface GalleryItem {
  cid: string
  rating: Rating
  caption: string | null
}

export interface AvatarResolver {
  /**
   * By DID, the handle is checked against the DID document both ways, which costs a handle lookup.
   * `verifyHandle: false` skips it and returns `handle: null`, for callers that never use the handle.
   */
  resolveIdentity(identifier: { kind: 'did' | 'handle'; value: string }, opts?: { verifyHandle?: boolean }): Promise<Identity | null>
  /** Candidates in resolution order (spec section 7). */
  candidates(identity: Identity, account?: Record<string, unknown> | null, subjectLabels?: SubjectLabel[]): Promise<Candidate[]>
  /** Gallery images in display order, empty when the account label hides the account. Blocked images are left out. */
  galleryItems(identity: Identity, account?: Record<string, unknown> | null, subjectLabels?: SubjectLabel[]): Promise<GalleryItem[]>
  /** Raw record from the user's PDS, or null. */
  getRecord(identity: Identity, collection: string, rkey: string): Promise<Record<string, unknown> | null>
  /** Original blob bytes from the PDS via com.atproto.sync.getBlob. */
  getBlob(identity: Identity, cid: string): Promise<Uint8Array>
  /** atproto apps the account has records in (issue #155), from describeRepo. Empty when the PDS cannot be read. */
  repoApps?(identity: Identity): Promise<{ id: string; name: string; url: string }[]>
}

/** Fixed log message for an avatar over its adapter's size limit. */
export const AVATAR_TOO_LARGE_LOG = 'adapter avatar over size limit'
/**
 * The delivery process has no channel from the indexer, so a new Tangled record can take up
 * to this long to show after a miss was cached.
 */
export const NO_RECORD_TTL_MS = 10 * 60_000
const NO_RECORD_MAX = 10_000

/** The DID document cache is refetched after 1 minute and dropped after 5, so key and PDS changes land quickly. */
const DID_CACHE_STALE_MS = 60_000
const DID_CACHE_MAX_MS = 5 * 60_000
/** Handle-to-DID answers are reused for a minute; the library looks handles up over the network on every call. */
const HANDLE_CACHE_TTL_MS = 60_000
const HANDLE_CACHE_MAX = 10_000

/** The parts of @atproto/identity's IdResolver the resolver uses. Tests pass a fake. */
export interface IdentityLookup {
  handle: { resolve(handle: string): Promise<string | undefined> }
  did: { resolveAtprotoData(did: string): Promise<{ did: string; handle: string; pds: string }> }
}

export interface AtprotoResolverOptions {
  index: IndexStore
  adapters: readonly ProfileAdapter[]
  /** Default: guardedFetch, which connects only to public addresses and never follows redirects. */
  fetch?: typeof globalThis.fetch
  /** Default: an IdResolver with no cache. */
  identity?: IdentityLookup
  log?: (msg: string, meta?: Record<string, unknown>) => void
  timeoutMs?: number
  /** Retries after the first attempt, for 5xx, network errors, and timeouts. Default 2. */
  maxRetries?: number
  /** Backoff before retry n (1-based). Default 100 ms then 300 ms. */
  backoffMs?: (attempt: number) => number
  sleep?: (ms: number) => Promise<void>
  negativeTtlMs?: number
  negativeMax?: number
  /** How long "no record" is remembered per DID and collection. Default 10 minutes. */
  noRecordTtlMs?: number
  /** Size cap for the no-record cache. Default 10,000 entries. */
  noRecordMax?: number
  /** Size cap for the original-bytes cache in MB. Default from BLOB_CACHE_MB, else 32. */
  blobCacheMb?: number
}

/** Handle-to-DID answers that resolved, kept briefly. Failed lookups are not kept, so a new handle is found at once. */
class HandleCache {
  private m = new Map<string, { did: string; exp: number }>()
  constructor(private ttlMs: number, private max: number) {}
  get(handle: string): string | undefined {
    const hit = this.m.get(handle)
    if (!hit) return undefined
    if (hit.exp <= Date.now()) {
      this.m.delete(handle)
      return undefined
    }
    return hit.did
  }
  set(handle: string, did: string): void {
    this.m.delete(handle)
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value as string)
    this.m.set(handle, { did, exp: Date.now() + this.ttlMs })
  }
}

/** Resolves identities with @atproto/identity and reads records from the user's PDS. */
export class AtprotoResolver implements AvatarResolver {
  private id: IdentityLookup
  private fetch: typeof globalThis.fetch
  private log: NonNullable<AtprotoResolverOptions['log']>
  private timeoutMs: number
  private maxRetries: number
  private backoffMs: (attempt: number) => number
  private sleep: (ms: number) => Promise<void>
  private failing: NegativeCache
  private noRecord: NegativeCache
  private originals: ByteLru
  private appsCache = new Map<string, { at: number; apps: { id: string; name: string; url: string }[] }>()
  private handles = new HandleCache(HANDLE_CACHE_TTL_MS, HANDLE_CACHE_MAX)

  constructor(private opts: AtprotoResolverOptions) {
    this.id = opts.identity ?? new IdResolver({ didCache: new MemoryCache(DID_CACHE_STALE_MS, DID_CACHE_MAX_MS) })
    this.fetch = opts.fetch ?? guardedFetch()
    this.log = opts.log ?? (() => {})
    this.timeoutMs = opts.timeoutMs ?? 5000
    this.maxRetries = opts.maxRetries ?? 2
    this.backoffMs = opts.backoffMs ?? ((n) => (n === 1 ? 100 : 300))
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.failing = new NegativeCache(opts.negativeTtlMs ?? 30_000, opts.negativeMax ?? 256)
    this.noRecord = new NegativeCache(opts.noRecordTtlMs ?? NO_RECORD_TTL_MS, opts.noRecordMax ?? NO_RECORD_MAX)
    this.originals = new ByteLru(Math.floor((opts.blobCacheMb ?? parseMb(process.env.BLOB_CACHE_MB, 32)) * 1024 * 1024))
  }

  async resolveIdentity(identifier: { kind: 'did' | 'handle'; value: string }, opts: { verifyHandle?: boolean } = {}): Promise<Identity | null> {
    let did = identifier.value
    if (identifier.kind === 'handle') {
      const resolved = await this.resolveHandle(identifier.value)
      if (!resolved) return null
      did = resolved
    }
    try {
      const data = await this.id.did.resolveAtprotoData(did)
      // A handle is only trusted when it and the DID document name each other.
      const handle = identifier.kind === 'handle'
        ? (data.handle === identifier.value ? data.handle : null)
        : opts.verifyHandle === false ? null : await this.verifiedHandle(data.handle, data.did)
      return { did: data.did, handle, pds: data.pds }
    } catch (err) {
      this.log('identity resolution failed', { did, err: String(err) })
      return null
    }
  }

  private async resolveHandle(handle: string): Promise<string | undefined> {
    const cached = this.handles.get(handle)
    if (cached !== undefined) return cached
    const did = await this.id.handle.resolve(handle)
    if (did !== undefined) this.handles.set(handle, did)
    return did
  }

  /** The DID document's handle when it is well formed and resolves back to the same DID, else null. */
  private async verifiedHandle(handle: string, did: string): Promise<string | null> {
    if (!isHandle(handle)) return null
    try {
      return (await this.resolveHandle(handle)) === did ? handle : null
    } catch (err) {
      this.log('handle check failed', { did, err: String(err) })
      return null
    }
  }

  /** Refuses any PDS endpoint that is not a public https origin, before a request is made. */
  async getRecord(identity: Identity, collection: string, rkey: string) {
    const base = normalizePdsEndpoint(identity.pds)
    if (!base) throw new Error('PDS endpoint is not usable')
    const url = new URL('/xrpc/com.atproto.repo.getRecord', base)
    url.searchParams.set('repo', identity.did)
    url.searchParams.set('collection', collection)
    url.searchParams.set('rkey', rkey)
    // A redirect is never followed: it is not ok, so it throws below.
    const res = await this.fetch(url, { signal: AbortSignal.timeout(this.timeoutMs), redirect: 'manual' })
    if (!res.ok) {
      discardBody(res)
      if (res.status === 400 || res.status === 404) return null
      throw new Error(`getRecord ${collection} returned ${res.status}`)
    }
    const body = (await readJsonCapped(res, PDS_JSON_MAX_BYTES)) as { value?: Record<string, unknown> }
    return body.value ?? null
  }

  /** Cached for 10 minutes per DID so a busy profile does not call the PDS on every view. */
  async repoApps(identity: Identity) {
    const hit = this.appsCache.get(identity.did)
    if (hit && Date.now() - hit.at < NO_RECORD_TTL_MS) return hit.apps
    const base = normalizePdsEndpoint(identity.pds)
    const found = base ? await detectAtprotoAppsForRepo({ pds: base.href, did: identity.did, fetch: this.fetch, timeoutMs: this.timeoutMs }) : []
    const apps = found.map(({ id, name, url }) => ({ id, name, url }))
    if (this.appsCache.size >= NO_RECORD_MAX) this.appsCache.clear()
    this.appsCache.set(identity.did, { at: Date.now(), apps })
    return apps
  }

  async getBlob(identity: Identity, cid: string) {
    const cacheKey = `${identity.did}/${cid}`
    const cached = this.originals.get(cacheKey)
    if (cached) {
      this.logBlob(identity, cid, 'cache_hit')
      return cached
    }
    const base = normalizePdsEndpoint(identity.pds)
    if (!base) {
      this.logBlob(identity, cid, 'invalid_endpoint')
      throw new BlobError('invalid_endpoint', 'PDS endpoint is not usable')
    }
    const host = base.host
    if (this.failing.has(host)) {
      this.logBlob(identity, cid, 'negative_cache', { host })
      throw new BlobError('upstream', 'PDS recently failed')
    }
    const url = new URL('/xrpc/com.atproto.sync.getBlob', base)
    url.searchParams.set('did', identity.did)
    url.searchParams.set('cid', cid)
    let lastStatus: number | undefined
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(this.backoffMs(attempt))
      let res: Response
      try {
        // The Bluesky PDS answers getBlob with a 307 to its blob store, so a safe redirect is followed (core:
        // fetchFollowingRedirects). The bytes are checked against the CID below, wherever they came from.
        res = await fetchFollowingRedirects(this.fetch, url, { signal: AbortSignal.timeout(this.timeoutMs) })
      } catch (err) {
        const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
        lastStatus = undefined
        this.logBlob(identity, cid, timeout ? 'timeout' : 'network_error', { host, attempt })
        continue
      }
      if (res.status === 404) {
        discardBody(res)
        this.logBlob(identity, cid, 'not_found', { host, status: 404, attempt })
        throw new BlobError('not_found', 'Blob not found on PDS', 404)
      }
      if (res.status >= 500) {
        discardBody(res)
        lastStatus = res.status
        this.logBlob(identity, cid, 'server_error', { host, status: res.status, attempt })
        continue
      }
      // A redirect that was not followed (unsafe target, or too many hops) lands here too.
      if (!res.ok) {
        discardBody(res)
        this.logBlob(identity, cid, 'client_error', { host, status: res.status, attempt })
        throw new BlobError('upstream', `PDS returned ${res.status}`, res.status)
      }
      let bytes: Uint8Array
      try {
        bytes = await readCapped(res, PDS_BLOB_MAX_BYTES)
      } catch (err) {
        if (!(err instanceof BodyTooLargeError)) throw err
        this.logBlob(identity, cid, 'too_large', { host, status: res.status, attempt })
        throw new BlobError('upstream', 'blob is over the size cap')
      }
      if (!bytesMatchCid(bytes, cid)) {
        this.logBlob(identity, cid, 'cid_mismatch', { host, attempt })
        throw new BlobError('upstream', 'blob bytes do not match CID')
      }
      this.failing.clear(host)
      this.originals.set(cacheKey, bytes)
      this.logBlob(identity, cid, 'ok', { host, status: res.status, attempt, bytes: bytes.byteLength })
      return bytes
    }
    this.failing.add(host)
    throw new BlobError('upstream', 'PDS unavailable', lastStatus)
  }

  /** Fixed log shape. Never includes headers, tokens, or URLs. */
  private logBlob(identity: Identity, cid: string, outcome: string, extra: { host?: string; status?: number; attempt?: number; bytes?: number } = {}) {
    this.log('getBlob', {
      outcome, did: identity.did, cid,
      host: extra.host ?? null, status: extra.status ?? null, attempt: extra.attempt ?? null, bytes: extra.bytes ?? null,
    })
  }

  async galleryItems(identity: Identity, account?: Record<string, unknown> | null, subjectLabels?: SubjectLabel[]): Promise<GalleryItem[]> {
    // Same account-level label rule as avatars. Gallery images are never avatar candidates.
    if ((await this.readAccountLabels(identity, account)).hidden) return []
    const out: GalleryItem[] = []
    const view = new LabelView(identity.did, subjectLabels ?? (await this.opts.index.labelsFor(identity.did)))
    const images = await this.opts.index.galleryImages(identity.did)
    const blocked = await this.opts.index.blockedAmong(identity.did, images.map((img) => img.cid))
    for (const img of images) {
      if (blocked.has(img.cid)) continue
      const uri = imageUri(identity.did, img.rkey)
      if (view.recordRemoved(uri)) continue
      out.push({ cid: img.cid, rating: view.effectiveRating(img.rating, uri), caption: img.caption ?? null })
    }
    return out
  }

  /**
   * Adapter record read with a short negative cache for "no record", keyed by DID and
   * collection. Errors are never cached. The Bluesky profile does not use this path because
   * its labels hide the whole account and must always be fresh.
   */
  private async readAdapterRecord(identity: Identity, collection: string, rkey: string) {
    const key = `${identity.did}\u0000${collection}`
    if (this.noRecord.has(key)) return null
    const record = await this.getRecord(identity, collection, rkey)
    if (!record) this.noRecord.add(key)
    return record
  }

  /**
   * The label covers the whole account, so a failed read hides everything: serving could reveal a labeled account.
   * A caller that already read the account's Bluesky record passes it in, so the PDS is asked once.
   */
  private async readAccountLabels(identity: Identity, account?: Record<string, unknown> | null): Promise<{ hidden: boolean; record: Record<string, unknown> | null }> {
    if (account !== undefined) return { hidden: selfLabelHidesAccount(account), record: account }
    const bsky = BLUESKY_PROFILE_ADAPTER
    try {
      const record = await this.getRecord(identity, bsky.collection, bsky.rkey)
      return { hidden: selfLabelHidesAccount(record), record }
    } catch (err) {
      this.log('profile label read failed', { did: identity.did, err: String(err) })
      return { hidden: true, record: null }
    }
  }

  async candidates(identity: Identity, account?: Record<string, unknown> | null, subjectLabels?: SubjectLabel[]): Promise<Candidate[]> {
    // The label covers the whole account, so it is read before any source is consulted.
    const bsky = BLUESKY_PROFILE_ADAPTER
    const labels = await this.readAccountLabels(identity, account)
    if (labels.hidden) return []
    const bskyRecord = labels.record

    const out: Candidate[] = []
    const view = new LabelView(identity.did, subjectLabels ?? (await this.opts.index.labelsFor(identity.did)))
    if (view.accountRemoved()) return []
    const images = await this.opts.index.serviceImages(identity.did)
    const sorted = [...images].sort((a, b) =>
      a.isDefault === b.isDefault ? b.createdAt.localeCompare(a.createdAt) : a.isDefault ? -1 : 1)
    const blocked = await this.opts.index.blockedAmong(identity.did, sorted.map((img) => img.cid))
    for (const img of sorted) {
      if (blocked.has(img.cid)) continue
      const uri = imageUri(identity.did, img.rkey)
      if (view.recordRemoved(uri)) continue
      out.push({
        source: img.isDefault ? 'blueyvatar-default' : 'blueyvatar',
        did: identity.did,
        blob: { cid: img.cid, mimeType: img.mimeType },
        rating: view.effectiveRating(img.rating, uri),
        updatedAt: img.createdAt,
      })
    }
    const active = activeAdapters(this.opts.adapters)
    // Start every record read at once, then decide in priority order. A fallback adapter's
    // read is speculative: its result is used only when the adapter it backs up has no record.
    const reads = active.map((adapter) =>
      adapter.collection === bsky.collection && adapter.rkey === bsky.rkey
        ? Promise.resolve(bskyRecord)
        : this.readAdapterRecord(identity, adapter.collection, adapter.rkey))
    const settled = await Promise.allSettled(reads)
    const absent = new Set<string>()
    for (const [i, adapter] of active.entries()) {
      // A fallback adapter is used only when the adapter it backs up has no record.
      const primary = adapter.fallbackFor
      if (primary && active.some((a) => a.id === primary) && !absent.has(primary)) continue
      const result = settled[i]
      if (!result) continue
      if (result.status === 'rejected') {
        // An adapter that errors is skipped and logged, never fails the request.
        this.log('adapter failed', { adapter: adapter.id, did: identity.did, err: String(result.reason) })
        continue
      }
      try {
        const record = result.value
        if (!record) {
          absent.add(adapter.id)
          continue
        }
        const blob = readBlobRef(getPath(record, adapter.avatarPath))
        if (!blob || !adapter.accept.includes(blob.mimeType)) continue
        if (adapter.maxAvatarBytes !== undefined && blob.size !== undefined && blob.size > adapter.maxAvatarBytes) {
          this.log(AVATAR_TOO_LARGE_LOG, { adapter: adapter.id, did: identity.did, size: blob.size, max: adapter.maxAvatarBytes })
          continue
        }
        if (await this.opts.index.isBlocked(identity.did, blob.cid)) continue
        // On app.bsky.actor.profile these labels cover the whole account (spec section 9).
        const recordUri = `at://${identity.did}/${adapter.collection}/${adapter.rkey}`
        if (view.recordRemoved(recordUri)) continue
        const rating = view.effectiveRating(ratingFromLabels(selfLabelValues(getPath(record, adapter.labelsPath))), recordUri)
        out.push({ source: `adapter:${adapter.id}`, did: identity.did, blob, rating })
      } catch (err) {
        this.log('adapter failed', { adapter: adapter.id, did: identity.did, err: String(err) })
      }
    }
    return out
  }
}
