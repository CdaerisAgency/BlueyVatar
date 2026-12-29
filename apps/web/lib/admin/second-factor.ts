import { decryptJson } from '@blueyvatar/core/verification'
import type { Q } from '../audit-log'
import { consumeRecoveryCode } from './recovery'
import { matchStep } from './totp'

export const CODE_MISMATCH = 'That code did not match. Check the time on your phone and try again.'

/** The base32 authenticator secret behind a stored (encrypted) value, or null when the admin has no authenticator yet. */
export function authenticatorSecret(enc: string | null): string | null {
  return enc ? decryptJson<string>(enc) : null
}

/**
 * One second-factor entry: six digits from the authenticator, or one recovery code. Each TOTP step and each recovery
 * code works once. `secretB32` is null when the admin has no authenticator yet, so only recovery codes can match.
 */
export async function checkSecondFactor(q: Q, adminId: number, secretB32: string | null, input: string, now = new Date()): Promise<boolean> {
  const compact = input.replace(/[\s-]/g, '')
  if (/^\d{6}$/.test(compact)) return secretB32 !== null && consumeTotp(q, adminId, secretB32, compact, now)
  return consumeRecoveryCode(q, adminId, compact, now)
}

/** Checks a TOTP code and burns its step, so the same code cannot start a second session or confirm twice. */
export async function consumeTotp(q: Q, adminId: number, secretB32: string, code: string, now = new Date()): Promise<boolean> {
  const step = matchStep(secretB32, code, now.getTime())
  if (step === null) return false
  const { rowCount } = await q.query('INSERT INTO admin_totp_used (admin_id, step) VALUES ($1, $2) ON CONFLICT DO NOTHING', [adminId, step])
  await q.query("DELETE FROM admin_totp_used WHERE used_at < $1::timestamptz - interval '1 day'", [now])
  return rowCount === 1
}
