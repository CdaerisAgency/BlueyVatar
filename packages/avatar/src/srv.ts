/**
 * Libravatar-style DNS SRV discovery for self-hosted avatar servers (issue #295, phase 1).
 *
 * Node only. Import from `@blueyvatar/avatar/srv`. It looks up
 * `_avatars-sec._tcp.<domain>` (HTTPS), then `_avatars._tcp.<domain>` (HTTP), follows only the
 * highest-priority SRV set with RFC 2782 weighted selection, and falls back to the normal
 * BlueyVatar origin when no usable record exists. See https://wiki.libravatar.org/api/ and
 * docs/research/dns-delegation-v2.md.
 */
import { Resolver } from 'node:dns/promises'
import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'
import { DEFAULT_BASE_URL } from './index.js'

/** One SRV answer, as `node:dns` returns it. */
export interface SrvRecord {
  name: string
  port: number
  priority: number
  weight: number
}

/** The slice of `node:dns/promises` Resolver that discovery needs. Inject a fake in tests. */
export interface SrvResolver {
  resolveSrv(name: string): Promise<SrvRecord[]>
  resolve4(host: string): Promise<string[]>
  resolve6(host: string): Promise<string[]>
}

export interface SrvServer {
  /** Lower-case host name, trailing dot removed. */
  host: string
  port: number
  secure: boolean
  priority: number
  weight: number
  /** The validated public addresses the host resolved to. Connect to these, not to a fresh lookup. */
  addresses: string[]
}

export interface DiscoveryResult {
  /**
   * Origin to pass as `baseUrl` to `avatarUrl()`. No trailing slash. For `srv` results this is a host name, so a
   * fetch to it resolves DNS again and can land on a different address. Callers that need the checked address
   * must connect to `server.addresses` and keep the host name for the Host header and TLS SNI.
   */
  baseUrl: string
  source: 'srv' | 'fallback'
  /** Present when `source` is `srv`. */
  server?: SrvServer
}

export interface SrvDiscoveryOptions {
  /** DNS resolver. Defaults to a `node:dns/promises` Resolver. */
  resolver?: SrvResolver
  /** Returns a number in [0, 1). Defaults to `Math.random`. Inject a seeded function in tests. */
  random?: () => number
  /** Clock in ms. Defaults to `Date.now`. */
  now?: () => number
  /** Origin used when no usable record exists. Defaults to https://img.blueyvatar.com. */
  fallbackBaseUrl?: string
  /** Look up `_avatars._tcp` (plain HTTP) after the HTTPS name. Default true, as Libravatar specifies. */
  allowInsecure?: boolean
  /** Per DNS query time limit in ms. Default 2000. */
  timeoutMs?: number
  /** Cache lifetime for a found SRV set in ms. Clamped to at least one day. Default one day. */
  cacheTtlMs?: number
  /** Cache lifetime when the domain has no record, in ms. Default one hour. */
  negativeTtlMs?: number
  /** Cache lifetime after a resolver failure, in ms. Default five minutes. */
  errorTtlMs?: number
}

export const MIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_NEGATIVE_TTL_MS = 60 * 60 * 1000
const DEFAULT_ERROR_TTL_MS = 5 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 2000
const MAX_RECORDS = 20
const MAX_CACHE_ENTRIES = 1000

export const SRV_NAME_SECURE = '_avatars-sec._tcp'
export const SRV_NAME_INSECURE = '_avatars._tcp'

const RESERVED_TLDS = new Set(['onion', 'local', 'arpa', 'localhost', 'internal', 'invalid', 'test', 'example', 'home', 'lan', 'corp'])

/**
 * Lower-cases a DNS name, removes one trailing dot, and returns it only when it is a valid public-style
 * host name: LDH labels, at most 63 characters each, 253 in total, at least two labels, a non-numeric
 * last label (so IP literals fail), and no reserved TLD. Returns null otherwise.
 */
export function sanitizeHostname(input: string): string | null {
  if (typeof input !== 'string') return null
  let host = input.trim().toLowerCase()
  if (host.endsWith('.')) host = host.slice(0, -1)
  if (!host || host.length > 253) return null
  const labels = host.split('.')
  if (labels.length < 2) return null
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return null
    if (!/^[a-z0-9-]+$/.test(label)) return null
    if (label.startsWith('-') || label.endsWith('-')) return null
  }
  const tld = labels[labels.length - 1] as string
  if (/^[0-9]+$/.test(tld) || RESERVED_TLDS.has(tld)) return null
  return host
}

function sanitizeDomain(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  // domainToASCII parses like a URL host and silently drops everything after "/", "?" or "#", so
  // only non-ASCII (IDN) input goes through it. Plain input is validated as given.
  // eslint-disable-next-line no-control-regex -- \u0000 starts the non-ASCII range being tested, not a control to strip
  const ascii = /[^\u0000-\u007f]/.test(trimmed) ? domainToASCII(trimmed) : trimmed
  return ascii ? sanitizeHostname(ascii) : null
}

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const out: number[] = []
  for (const p of parts) {
    if (!/^[0-9]{1,3}$/.test(p)) return null
    const n = Number(p)
    if (n > 255) return null
    out.push(n)
  }
  return out
}

function isPublicIPv4(o: number[]): boolean {
  const [a, b, c] = o as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 100 && b >= 64 && b <= 127) return false // carrier-grade NAT
  if (a === 169 && b === 254) return false // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 192 && b === 88 && c === 99) return false
  if (a === 192 && b === 168) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  if (a >= 224) return false // multicast, reserved, broadcast
  return true
}

/** Expands an IPv6 literal to eight 16-bit groups, or null when it is malformed. */
function parseIPv6(ip: string): number[] | null {
  if (ip.includes('%')) return null
  let text = ip.toLowerCase()
  const lastColon = text.lastIndexOf(':')
  const tail = text.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail)
    if (!v4) return null
    const hi = ((v4[0] as number) << 8) | (v4[1] as number)
    const lo = ((v4[2] as number) << 8) | (v4[3] as number)
    text = `${text.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const toGroups = (s: string): number[] | null => {
    if (s === '') return []
    const groups: number[] = []
    for (const g of s.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null
      groups.push(parseInt(g, 16))
    }
    return groups
  }
  const head = toGroups(halves[0] as string)
  if (!head) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const rest = toGroups(halves[1] as string)
  if (!rest) return null
  const missing = 8 - head.length - rest.length
  if (missing < 1) return null
  return [...head, ...new Array<number>(missing).fill(0), ...rest]
}

/**
 * True only for a globally routable unicast address. Rejects loopback, private (RFC 1918, ULA),
 * link-local, carrier-grade NAT, documentation, benchmarking, multicast, reserved, unspecified, and
 * IPv6 forms that embed an IPv4 address (mapped, NAT64, 6to4, Teredo) unless that address is public.
 */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) {
    const o = parseIPv4(ip)
    return o !== null && isPublicIPv4(o)
  }
  if (kind !== 6) return false
  const g = parseIPv6(ip)
  if (!g) return false
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number]
  const v4 = [g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]
  if (g.every((x) => x === 0)) return false // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return false // ::1 and IPv4-compatible
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) return isPublicIPv4(v4) // mapped
  if (g0 === 0x64 && g1 === 0xff9b) return false // NAT64
  if ((g0 & 0xfe00) === 0xfc00) return false // unique local
  if ((g0 & 0xffc0) === 0xfe80) return false // link-local
  if ((g0 & 0xffc0) === 0xfec0) return false // site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return false // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return false // documentation
  if (g0 === 0x2001 && g1 === 0) return false // Teredo
  if (g0 === 0x2002) return false // 6to4
  if ((g0 & 0xe000) !== 0x2000) return false // outside global unicast 2000::/3
  return true
}

function normalizeSrv(rec: unknown): SrvRecord | null {
  if (typeof rec !== 'object' || rec === null) return null
  const r = rec as Record<string, unknown>
  const { name, port, priority, weight } = r
  if (typeof name !== 'string') return null
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null
  if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 65535) return null
  if (typeof weight !== 'number' || !Number.isInteger(weight) || weight < 0 || weight > 65535) return null
  return { name, port, priority, weight }
}

/**
 * RFC 2782 weighted selection within one priority group. Weight-0 entries come first in the running
 * sum, so they are chosen only rarely when other entries have weight. `random` returns [0, 1).
 */
export function pickWeighted<T extends { weight: number }>(group: readonly T[], random: () => number = Math.random): T | undefined {
  if (group.length === 0) return undefined
  const ordered = [...group.filter((r) => r.weight === 0), ...group.filter((r) => r.weight > 0)]
  const total = ordered.reduce((sum, r) => sum + r.weight, 0)
  const r = Math.floor(random() * (total + 1)) // 0..total inclusive, as in RFC 2782
  let running = 0
  for (const rec of ordered) {
    running += rec.weight
    if (running >= r) return rec
  }
  return ordered[ordered.length - 1]
}

/** Keeps only the lowest priority number (the highest-priority set) among the records. */
function highestPriorityGroup<T extends { priority: number }>(records: readonly T[]): T[] {
  if (records.length === 0) return []
  const best = Math.min(...records.map((r) => r.priority))
  return records.filter((r) => r.priority === best)
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('DNS query timed out'), { code: 'ETIMEOUT' })), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

const NO_RECORD_CODES = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN'])
function isNoRecord(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code
  return typeof code === 'string' && NO_RECORD_CODES.has(code)
}

function serverOrigin(s: Pick<SrvServer, 'host' | 'port' | 'secure'>): string {
  const defaultPort = s.secure ? 443 : 80
  return `${s.secure ? 'https' : 'http'}://${s.host}${s.port === defaultPort ? '' : `:${s.port}`}`
}

type Outcome = { kind: 'servers'; servers: SrvServer[] } | { kind: 'none' } | { kind: 'error' }

interface CacheEntry {
  outcome: Outcome
  expiresAt: number
}

export interface SrvDiscovery {
  /**
   * Resolves where avatars for `domain` (the part of the email address after `@`) are served.
   * Never throws for DNS problems; it returns the fallback origin instead.
   */
  discover(domain: string | null | undefined): Promise<DiscoveryResult>
  /** Empties the cache. */
  clear(): void
}

export function createSrvDiscovery(options: SrvDiscoveryOptions = {}): SrvDiscovery {
  const resolver: SrvResolver = options.resolver ?? new Resolver()
  const random = options.random ?? Math.random
  const now = options.now ?? Date.now
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const allowInsecure = options.allowInsecure ?? true
  const fallbackBase = (options.fallbackBaseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const positiveTtl = Math.max(options.cacheTtlMs ?? MIN_CACHE_TTL_MS, MIN_CACHE_TTL_MS)
  const negativeTtl = options.negativeTtlMs ?? DEFAULT_NEGATIVE_TTL_MS
  const errorTtl = options.errorTtlMs ?? DEFAULT_ERROR_TTL_MS

  const cache = new Map<string, CacheEntry>()
  const inflight = new Map<string, Promise<CacheEntry>>()

  const fallback = (): DiscoveryResult => ({ baseUrl: fallbackBase, source: 'fallback' })

  /** Resolves a host and returns its addresses only when every one is public. */
  async function publicAddresses(host: string): Promise<string[] | null> {
    const [v4, v6] = await Promise.all([
      withTimeout(resolver.resolve4(host), timeoutMs).catch((e: unknown) => (isNoRecord(e) ? [] : Promise.reject(e))),
      withTimeout(resolver.resolve6(host), timeoutMs).catch((e: unknown) => (isNoRecord(e) ? [] : Promise.reject(e))),
    ])
    const all = [...v4, ...v6]
    if (all.length === 0) return null
    return all.every(isPublicAddress) ? all : null
  }

  /** Looks up one SRV name. Returns validated servers, or null when the name has no usable record. */
  async function lookup(domain: string, label: string, secure: boolean): Promise<SrvServer[] | null> {
    let raw: SrvRecord[]
    try {
      raw = await withTimeout(resolver.resolveSrv(`${label}.${domain}`), timeoutMs)
    } catch (err) {
      if (isNoRecord(err)) return null
      throw err
    }
    const sanitized: Array<SrvRecord & { host: string }> = []
    for (const rec of (Array.isArray(raw) ? raw : []).slice(0, MAX_RECORDS)) {
      const n = normalizeSrv(rec)
      if (!n) continue
      const host = sanitizeHostname(n.name) // a "." target (service not offered) fails here
      if (host) sanitized.push({ ...n, host })
    }
    // Only the highest-priority set is ever used, even when none of its members turn out to be safe.
    const group = highestPriorityGroup(sanitized)
    const servers: SrvServer[] = []
    for (const rec of group) {
      let addresses: string[] | null
      try {
        addresses = await publicAddresses(rec.host)
      } catch (err) {
        if (isNoRecord(err)) continue
        throw err
      }
      if (addresses) servers.push({ host: rec.host, port: rec.port, secure, priority: rec.priority, weight: rec.weight, addresses })
    }
    return servers.length > 0 ? servers : null
  }

  async function load(domain: string): Promise<CacheEntry> {
    try {
      const secure = await lookup(domain, SRV_NAME_SECURE, true)
      if (secure) return { outcome: { kind: 'servers', servers: secure }, expiresAt: now() + positiveTtl }
      if (allowInsecure) {
        const plain = await lookup(domain, SRV_NAME_INSECURE, false)
        if (plain) return { outcome: { kind: 'servers', servers: plain }, expiresAt: now() + positiveTtl }
      }
      return { outcome: { kind: 'none' }, expiresAt: now() + negativeTtl }
    } catch {
      return { outcome: { kind: 'error' }, expiresAt: now() + errorTtl }
    }
  }

  function remember(domain: string, entry: CacheEntry): void {
    if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(domain)) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(domain, entry)
  }

  return {
    async discover(input: string | null | undefined): Promise<DiscoveryResult> {
      const domain = sanitizeDomain(input)
      if (!domain) return fallback()
      let entry = cache.get(domain)
      if (!entry || entry.expiresAt <= now()) {
        let pending = inflight.get(domain)
        if (!pending) {
          pending = load(domain).finally(() => inflight.delete(domain))
          inflight.set(domain, pending)
        }
        entry = await pending
        remember(domain, entry)
      }
      if (entry.outcome.kind !== 'servers') return fallback()
      const server = pickWeighted(entry.outcome.servers, random)
      if (!server) return fallback()
      return { baseUrl: serverOrigin(server), source: 'srv', server }
    },
    clear(): void {
      cache.clear()
    },
  }
}

let shared: SrvDiscovery | undefined

/**
 * Convenience wrapper around a module-level discovery instance (shared cache, system DNS). Pass
 * `options` only on the first call; later options are ignored. Use `createSrvDiscovery` for control.
 */
export function discoverAvatarServer(domain: string | null | undefined, options?: SrvDiscoveryOptions): Promise<DiscoveryResult> {
  shared ??= createSrvDiscovery(options)
  return shared.discover(domain)
}

/** Returns the domain part of an email address, or null. Lower-cases it and ignores everything before the last `@`. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@')
  if (at < 1 || at === email.length - 1) return null
  return email.slice(at + 1).trim().toLowerCase() || null
}
