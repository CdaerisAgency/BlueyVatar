import { createHmac } from 'node:crypto'
import { safeEqual } from './constant-time'

/** Signed session cookie that holds the DID and the id of its session row. Format: did.expiresAtMs.sid.hmac */
export const COOKIE_NAME = 'bv_session'
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

function mac(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url')
}

/** Session ids are `s` plus 22 base64url characters (16 random bytes). */
const SID = /^s[A-Za-z0-9_-]{22}$/

export type SessionClaims = { did: string; sid: string }

/**
 * Cookies read `did.expiresAtMs.sid.hmac` so the server can list and revoke them. The older `did.expiresAtMs.hmac`
 * form, issued before sessions were tracked, is no longer accepted: every such cookie expired by 2026-12-11.
 */
export function signSession(did: string, secret: string, now: number, sid: string): string {
  const body = `${did}.${now + SESSION_TTL_MS}.${sid}`
  return `${body}.${mac(secret, body)}`
}

export function parseSession(value: string | undefined, secret: string, now: number): SessionClaims | null {
  if (!value) return null
  const i = value.lastIndexOf('.')
  if (i < 0) return null
  const body = value.slice(0, i)
  const given = Buffer.from(value.slice(i + 1))
  const want = Buffer.from(mac(secret, body))
  if (!safeEqual(given, want)) return null
  const j = body.lastIndexOf('.')
  if (j < 0) return null
  const sid = body.slice(j + 1)
  if (!SID.test(sid)) return null
  const rest = body.slice(0, j)
  const k = rest.lastIndexOf('.')
  if (k < 0) return null
  const did = rest.slice(0, k)
  const expiresAt = Number(rest.slice(k + 1))
  if (!did || !Number.isFinite(expiresAt) || expiresAt <= now) return null
  return { did, sid }
}
