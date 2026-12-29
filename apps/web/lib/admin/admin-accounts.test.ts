import { describe, expect, it } from 'vitest'
import { encryptJson } from '@blueyvatar/core/verification'
import { testDbUrl, useSchema } from '../testing/pg-schema'
import { acceptInvite, loadInvite, resetAuthenticator, setInvitePassword, type InviteView } from './invites'
import { signOutEverywhere } from './accounts'
import { startReset } from './resets'
import { createAdminSession, readAdminSession } from './session'
import { storeRecoveryCodes } from './recovery'
import { codeFor, base32Decode, newTotpSecret, stepAt } from './totp'
import { hashPassword } from './passwords'
import { getWellness, saveWellness } from './wellness'
import { adminActor } from './config'

const PASSWORD = 'Harbor-lantern-2041-violet'
const NOW = new Date('2026-12-01T12:00:00Z')
const HOUR = 3_600_000

const secretOf = (view: InviteView | null): string => {
  if (!view?.secret) throw new Error('the invite has no candidate secret')
  return view.secret
}

describe.skipIf(!testDbUrl)('admin accounts', () => {
  const pool = useSchema('admin_accounts', { migrations: 'all' })
  let n = 0

  /** Inserts an account the way the app stores one. `enrolled: false` leaves it with no authenticator. */
  const seed = async (opts: { role?: 'owner' | 'admin'; enrolled?: boolean } = {}) => {
    const { role = 'admin', enrolled = true } = opts
    const email = `admin${++n}@example.test`
    const secret = enrolled ? newTotpSecret() : null
    const res = await pool.query(
      'INSERT INTO admin_accounts (email, role, password_hash, totp_secret_enc, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [email, role, await hashPassword(PASSWORD), secret ? encryptJson(secret) : null, 'cli'],
    )
    return { id: Number(res.rows[0].id), email, secret }
  }

  const recoveryCount = async (adminId: number) =>
    (await pool.query('SELECT count(*)::int AS n FROM admin_recovery_codes WHERE admin_id = $1', [adminId])).rows[0].n as number

  it('a setup link works once and expires after 24 hours', async () => {
    const owner = await seed({ role: 'owner' })
    const target = await seed()
    const issued = await resetAuthenticator(pool, owner.id, target.id, NOW)
    if (!issued.ok) throw new Error(issued.message)
    const { token } = issued.value

    expect(await loadInvite(pool, token, new Date(NOW.getTime() + 25 * HOUR))).toBeNull()

    expect(await setInvitePassword(pool, token, PASSWORD, NOW)).toMatchObject({ ok: true })
    const code = codeFor(base32Decode(secretOf(await loadInvite(pool, token, NOW))), stepAt(NOW.getTime()))
    const accepted = await acceptInvite(pool, token, code, NOW)
    if (!accepted.ok) throw new Error(accepted.message)
    expect(accepted.value.codes).toHaveLength(10)
    expect(await acceptInvite(pool, token, code, NOW)).toMatchObject({ ok: false })

    const row = (await pool.query('SELECT password_hash, totp_candidate_enc, used_at FROM admin_invites WHERE admin_id = $1', [target.id])).rows[0]
    expect(row.password_hash).toBeNull()
    expect(row.totp_candidate_enc).toBeNull()
    expect(row.used_at).not.toBeNull()
  })

  it('a setup link enrolls a new authenticator, clears the old recovery codes, and ends sessions', async () => {
    const owner = await seed({ role: 'owner' })
    const target = await seed()
    await storeRecoveryCodes(pool, target.id, ['old-recovery-code'])
    const sessionToken = await createAdminSession(pool, target.id, NOW)

    const issued = await resetAuthenticator(pool, owner.id, target.id, NOW)
    if (!issued.ok) throw new Error(issued.message)
    expect(await readAdminSession(pool, sessionToken, NOW)).toBeNull()
    expect(await recoveryCount(target.id)).toBe(0)
    expect((await pool.query('SELECT totp_secret_enc FROM admin_accounts WHERE id = $1', [target.id])).rows[0].totp_secret_enc).toBeNull()

    await setInvitePassword(pool, issued.value.token, PASSWORD, NOW)
    const code = codeFor(base32Decode(secretOf(await loadInvite(pool, issued.value.token, NOW))), stepAt(NOW.getTime()))
    expect(await acceptInvite(pool, issued.value.token, code, NOW)).toMatchObject({ ok: true })
    expect(await recoveryCount(target.id)).toBe(10)
    expect((await pool.query('SELECT totp_secret_enc FROM admin_accounts WHERE id = $1', [target.id])).rows[0].totp_secret_enc).not.toBeNull()
  })

  it('an owner cannot reset their own authenticator', async () => {
    const owner = await seed({ role: 'owner' })
    expect(await resetAuthenticator(pool, owner.id, owner.id, NOW)).toMatchObject({ ok: false })
  })

  it('a forgot-password reset needs an enrolled authenticator', async () => {
    const enrolled = await seed()
    const bare = await seed({ enrolled: false })
    expect(await startReset(pool, enrolled.email, NOW)).toEqual(expect.any(String))
    expect(await startReset(pool, bare.email, NOW)).toBeNull()
  })

  it('sign out everywhere ends every session for that admin only', async () => {
    const a = await seed()
    const b = await seed()
    const aTokens = [await createAdminSession(pool, a.id, NOW), await createAdminSession(pool, a.id, NOW)]
    const bToken = await createAdminSession(pool, b.id, NOW)

    await signOutEverywhere(pool, a.id)

    for (const t of aTokens) expect(await readAdminSession(pool, t, NOW)).toBeNull()
    expect(await readAdminSession(pool, bToken, NOW)).not.toBeNull()
  })

  it('wellness preferences are saved and read per admin', async () => {
    const other = await getWellness(pool, adminActor(2))
    await saveWellness(pool, adminActor(1), { blurPx: 4, grayscale: true })
    expect(await getWellness(pool, adminActor(1))).toEqual({ blurPx: 4, grayscale: true })
    expect(await getWellness(pool, adminActor(2))).toEqual(other)
  })
})
