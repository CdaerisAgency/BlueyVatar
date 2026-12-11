import { createHash } from 'node:crypto'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { entitlementsFor, normalizeTier, type Tier } from '@blueyvatar/core'
import type { SiteSettings } from '@blueyvatar/core/settings'
import type { ErrorCode } from './errors.js'
import { requestHost } from './http.js'
import { hostAllowed, keyExpired, type LicenseStore, type RateLimiter, type RateWindow } from './licenses.js'

export interface RequestInfo {
  headerKey: string | undefined
  tokenParam: string | undefined
  origin: string | undefined
  referer: string | undefined
  clientIp: string
}

/** Requests per hour that may carry an unknown key before the client is refused. */
const INVALID_KEY_PER_HOUR = 30
/** How long an unknown API key stays remembered, by digest, so a repeat costs no lookup. */
const UNKNOWN_KEY_TTL_MS = 10 * 60_000
/** Most unknown keys remembered at once. The oldest goes first. */
const UNKNOWN_KEY_CAP = 10_000

/**
 * The address a client's limits are keyed on. An IPv6 client is limited per /64, since one host
 * controls a whole /64 and could rotate through its addresses. IPv4 and IPv4-mapped addresses are their own key.
 */
export function rateKeyForIp(ip: string): string {
  const [addr = ip] = ip.split('%')
  if (!addr.includes(':')) return ip
  const mapped = /^::ffff:(?:(\d{1,3}(?:\.\d{1,3}){3})|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(addr)
  if (mapped) {
    const [, dotted, hiHex, loHex] = mapped
    if (dotted) return dotted
    const hi = parseInt(hiHex!, 16)
    const lo = parseInt(loHex!, 16)
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
  }
  const [headPart = '', tailPart = ''] = addr.split('::')
  const head = headPart ? headPart.split(':') : []
  const tail = tailPart ? tailPart.split(':') : []
  const groups = [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`
}

export type EntitlementResult =
  | { ok: true; tier: Tier; licenseId: string | null; /** Null for anonymous callers. */ keyKind: 'secret' | 'publishable' | null; window: RateWindow }
  | { ok: false; status: ContentfulStatusCode; code: ErrorCode; message: string; window?: RateWindow; /** True when a 429 came from a request limit, not a bad key or origin. */ overLimit: boolean }

/**
 * API keys that failed the lookup, remembered by SHA-256 digest so a repeated bogus key costs no
 * Postgres query. Bounded: past the cap the oldest entry goes first. Keys themselves are not kept.
 */
export class UnknownKeyCache {
  /** Digest to expiry instant. Entries are inserted in expiry order, since the TTL is constant. */
  private expires = new Map<string, number>()
  constructor(private now: () => number = Date.now) {}

  has(key: string): boolean {
    const digest = createHash('sha256').update(key).digest('hex')
    const until = this.expires.get(digest)
    if (until === undefined) return false
    if (until > this.now()) return true
    this.expires.delete(digest)
    return false
  }

  add(key: string): void {
    const digest = createHash('sha256').update(key).digest('hex')
    this.expires.delete(digest)
    if (this.expires.size >= UNKNOWN_KEY_CAP) this.expires.delete(this.expires.keys().next().value!)
    this.expires.set(digest, this.now() + UNKNOWN_KEY_TTL_MS)
  }
}

/** Steps 1 to 4 of the request pipeline in spec section 12. */
export async function checkEntitlement(
  info: RequestInfo,
  licenses: LicenseStore,
  limiter: RateLimiter,
  settings: SiteSettings,
  unknownKeys: UnknownKeyCache,
  now: Date = new Date(),
): Promise<EntitlementResult> {
  const raw = info.headerKey ?? info.tokenParam
  if (!raw) {
    const window = await limiter.hit(`ip:${info.clientIp}`, settings.anonymousDaily, 86400)
    if (window.exceeded) {
      return { ok: false, status: 429, code: 'rate_limited', message: 'Anonymous daily limit reached', window, overLimit: true }
    }
    return { ok: true, tier: 'free', licenseId: null, keyKind: null, window }
  }

  // A key already known to be unknown is refused without a lookup or a limiter hit.
  if (unknownKeys.has(raw)) return { ok: false, status: 401, code: 'invalid_key', message: 'Unknown API key', overLimit: false }
  const found = await licenses.findKey(raw)
  if (!found) {
    unknownKeys.add(raw)
    // Each miss costs a Postgres lookup, so misses are counted per client and refused past the cap.
    const miss = await limiter.hit(`badkey:${info.clientIp}`, INVALID_KEY_PER_HOUR, 3600)
    if (miss.exceeded) return { ok: false, status: 429, code: 'rate_limited', message: 'Too many invalid API keys', window: miss, overLimit: false }
    return { ok: false, status: 401, code: 'invalid_key', message: 'Unknown API key', overLimit: false }
  }
  const { key, license } = found
  if (keyExpired(key.expiresAt, now)) {
    return { ok: false, status: 401, code: 'key_expired', message: 'This API key has expired. Create a new key in your account.', overLimit: false }
  }
  // Past due is served: the store already drops the tier to Free once the grace period ends.
  if (license.status !== 'active' && license.status !== 'past_due') {
    return { ok: false, status: 402, code: 'license_inactive', message: `License is ${license.status}`, overLimit: false }
  }
  // A publishable key's domain list applies to every request, header or token, not only browser ones.
  if (key.kind === 'publishable' && key.domains.length > 0) {
    const host = requestHost(info)
    if (!host || !hostAllowed(host, key.domains)) {
      return { ok: false, status: 403, code: 'origin_not_allowed', message: 'Origin is not on this key\'s domain list', overLimit: false }
    }
  }
  if (key.kind === 'secret' && info.headerKey === undefined) {
    return { ok: false, status: 401, code: 'invalid_key', message: 'Server keys must be sent in the x-api-key header', overLimit: false }
  }

  const ent = entitlementsFor(license.tier, settings)
  const window = ent.keyedDaily !== null
    ? await limiter.hit(`lic:${license.licenseId}:d`, ent.keyedDaily, 86400)
    : ent.keyedMonthly !== null
      ? await limiter.hit(`lic:${license.licenseId}:m`, ent.keyedMonthly, 30 * 86400)
      : { limit: 0, remaining: 0, reset: 0, exceeded: false }
  if (ent.overage === 'blocked' && window.exceeded) {
    return { ok: false, status: 429, code: 'rate_limited', message: 'Included volume reached', window, overLimit: true }
  }
  return { ok: true, tier: normalizeTier(license.tier), licenseId: license.licenseId, keyKind: key.kind, window }
}

