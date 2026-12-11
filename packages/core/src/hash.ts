import { createHash } from 'node:crypto'

/** The delivery API accepts only SHA256 hex hashes (spec sections 6 and 7). */
const SHA256_HEX = /^[0-9a-f]{64}$/

export function isSha256Hex(value: string): boolean {
  return SHA256_HEX.test(value)
}

/**
 * The delivery route also accepts MD5 hex hashes, which older Gravatar and Libravatar clients
 * still send (spec section 13, item 2). MD5 is only a lookup key here, never a secret.
 */
const MD5_HEX = /^[0-9a-f]{32}$/

export function isMd5Hex(value: string): boolean {
  return MD5_HEX.test(value)
}

/** MD5 hex of the same normalized email that `emailHash` uses. */
export function emailMd5(email: string): string {
  return createHash('md5').update(email.trim().toLowerCase()).digest('hex')
}

/** Same normalization Gravatar uses: trim, lowercase, SHA256 hex. */
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
}

const DID = /^did:(plc|web):[a-zA-Z0-9._:%-]+$/
const HANDLE = /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/

/** atproto handle syntax: dot-separated DNS labels, at most 253 characters, last label starting with a letter. */
export function isHandle(v: string): boolean {
  return v.length <= 253 && HANDLE.test(v)
}

export type Identifier =
  | { kind: 'did'; value: string }
  | { kind: 'handle'; value: string }
  | { kind: 'hash'; value: string }

export function parseIdentifier(raw: string): Identifier | null {
  const v = raw.trim()
  if (isSha256Hex(v.toLowerCase())) return { kind: 'hash', value: v.toLowerCase() }
  if (DID.test(v)) return { kind: 'did', value: v }
  const h = v.replace(/^@/, '').toLowerCase()
  if (isHandle(h)) return { kind: 'handle', value: h }
  return null
}

/**
 * Salt for the IP and DID hashes used by rate limits and report dedupe. REPORT_IP_SECRET wins over
 * SESSION_SECRET. Production must set one; a published constant salt would make the hashes reversible.
 */
export function saltSecret(env: Record<string, string | undefined> = process.env): string {
  const s = env.REPORT_IP_SECRET ?? env.SESSION_SECRET
  if (s) return s
  if (env.NODE_ENV === 'production') throw new Error('REPORT_IP_SECRET or SESSION_SECRET must be set')
  return 'blueyvatar'
}
