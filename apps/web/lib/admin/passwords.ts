import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { PASSWORD_MAX, PASSWORD_MIN } from './config'

/**
 * Admin passwords: scrypt with a random 16-byte salt. The stored form is `$scrypt$ln=17,r=8,p=1$<salt>$<hash>` (base64),
 * so the cost can change later without breaking old hashes.
 */
const COST = { N: 2 ** 17, r: 8, p: 1 } as const
const KEYLEN = 32
const SALT_BYTES = 16
const OPTIONS: ScryptOptions = { N: COST.N, r: COST.r, p: COST.p, maxmem: 256 * 1024 * 1024 }

function derive(password: string, salt: Buffer, opts: ScryptOptions, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt, OPTIONS, KEYLEN)
  return `$scrypt$ln=${Math.log2(COST.N)},r=${COST.r},p=${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 5 || parts[1] !== 'scrypt') return false
  const params = Object.fromEntries(parts[2]!.split(',').map((kv) => kv.split('=') as [string, string]))
  const N = 2 ** Number(params.ln)
  const r = Number(params.r)
  const p = Number(params.p)
  if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p)) return false
  const want = Buffer.from(parts[4]!, 'base64')
  const got = await derive(password, Buffer.from(parts[3]!, 'base64'), { N, r, p, maxmem: 256 * 1024 * 1024 }, want.length)
  return timingSafeEqual(got, want)
}

/**
 * A fixed hash of a random password that no one knows, with the same cost as a real one. verifyAbsent checks against it
 * so a wrong email takes as long as a wrong password, and no lazy setup is needed.
 */
const ABSENT_HASH = '$scrypt$ln=17,r=8,p=1$Lzg2qMXc+A3be92ESOlrMQ==$Ia18oJ3OgPf7sbdNfv9q0Y6zbe/Gt18vRxiV575RcL4='

/** Runs a real verification when no account matches. The result is ignored. */
export async function verifyAbsent(password: string): Promise<void> {
  await verifyPassword(password, ABSENT_HASH)
}

/** Null when the password is acceptable for the account, else the reason to show. */
export function passwordProblem(password: string, email: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`
  if (password.toLowerCase() === email.toLowerCase()) return 'Choose a password that is different from your email address.'
  return null
}
