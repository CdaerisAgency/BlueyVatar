import { createHmac, randomBytes } from 'node:crypto'
import { saltSecret } from '@blueyvatar/core/hash'
import type { Q } from '../audit-log'

/**
 * Recovery codes: 10 per admin, 10 characters each, shown as two groups of five. The alphabet leaves out 0, 1, I and O
 * so a code read aloud or copied by hand stays unambiguous. 32 symbols, so each byte maps with no bias.
 */
export const RECOVERY_COUNT = 10
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LEN = 10

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_COUNT }, () => {
    const s = Array.from(randomBytes(CODE_LEN), (b) => ALPHABET[b & 31]).join('')
    return `${s.slice(0, 5)}-${s.slice(5)}`
  })
}

function hashCode(normalized: string): string {
  return createHmac('sha256', saltSecret()).update(`admin-recovery:${normalized}`).digest('hex')
}

/** Replaces every recovery code for the admin with the given set. Stored as keyed HMAC; the codes are never kept. */
export async function storeRecoveryCodes(q: Q, adminId: number, codes: readonly string[]): Promise<void> {
  await q.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [adminId])
  await q.query(
    'INSERT INTO admin_recovery_codes (admin_id, code_hash) SELECT $1, h FROM unnest($2::text[]) AS h',
    [adminId, codes.map((c) => hashCode(c.replace(/-/g, '').toUpperCase()))],
  )
}

/** Burns one unused recovery code. True only when it matched and was unused. */
export async function consumeRecoveryCode(q: Q, adminId: number, input: string, now = new Date()): Promise<boolean> {
  const normalized = input.replace(/[\s-]/g, '').toUpperCase()
  if (normalized.length !== CODE_LEN) return false
  const { rowCount } = await q.query(
    'UPDATE admin_recovery_codes SET used_at = $3 WHERE admin_id = $1 AND code_hash = $2 AND used_at IS NULL',
    [adminId, hashCode(normalized), now],
  )
  return rowCount === 1
}
