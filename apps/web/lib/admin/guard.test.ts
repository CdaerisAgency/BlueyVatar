import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Redirect } from '../testing/next-redirect'
import { requireAdmin, requireAdminDid } from './guard'

const h = vi.hoisted(() => ({
  signedIn: null as string | null,
  token: undefined as string | undefined,
  query: vi.fn(),
  signedInDid: vi.fn(),
}))

const ADMIN = `did:plc:${'a'.repeat(24)}`
const OTHER = `did:plc:${'b'.repeat(24)}`

vi.mock('next/navigation', () => import('../testing/next-redirect'))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bv_admin' && h.token ? { value: h.token } : undefined) }),
}))
vi.mock('../auth', () => ({ signedInDid: h.signedInDid }))

const notFoundMessage = 'NEXT_NOT_FOUND'

const enable = () => {
  vi.stubEnv('ADMIN_DIDS', ADMIN)
  vi.stubEnv('ADMIN_TOTP_SECRET', 'JBSWY3DPEHPK3PXP')
}

describe('admin guard', () => {
  const savedDb = process.env.DATABASE_URL
  const savedPool = (globalThis as { __bvPool?: unknown }).__bvPool

  beforeEach(() => {
    h.signedIn = null
    h.token = undefined
    h.query.mockReset()
    h.signedInDid.mockReset()
    h.signedInDid.mockImplementation(async () => h.signedIn)
    process.env.DATABASE_URL = 'postgres://unused/admin-guard'
    ;(globalThis as { __bvPool?: unknown }).__bvPool = { query: h.query }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    if (savedDb === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = savedDb
    ;(globalThis as { __bvPool?: unknown }).__bvPool = savedPool
  })

  describe('requireAdminDid', () => {
    it('answers not-found without looking at the session when admin is not configured', async () => {
      vi.stubEnv('ADMIN_DIDS', ADMIN)
      vi.stubEnv('ADMIN_TOTP_SECRET', '')
      h.signedIn = ADMIN
      await expect(requireAdminDid()).rejects.toThrow(notFoundMessage)
      expect(h.signedInDid).not.toHaveBeenCalled()
    })

    it('answers not-found to a signed-in account that is not on the allowlist', async () => {
      enable()
      h.signedIn = OTHER
      await expect(requireAdminDid()).rejects.toThrow(notFoundMessage)
    })

    it('answers not-found to a signed-out visitor', async () => {
      enable()
      h.signedIn = null
      await expect(requireAdminDid()).rejects.toThrow(notFoundMessage)
    })

    it('answers not-found to an admin when no database is configured', async () => {
      enable()
      h.signedIn = ADMIN
      delete process.env.DATABASE_URL
      ;(globalThis as { __bvPool?: unknown }).__bvPool = undefined
      await expect(requireAdminDid()).rejects.toThrow(notFoundMessage)
    })

    it('returns the admin DID and pool to an allowlisted account', async () => {
      enable()
      h.signedIn = ADMIN
      const { did, pool } = await requireAdminDid()
      expect(did).toBe(ADMIN)
      expect(pool).toBe((globalThis as { __bvPool?: unknown }).__bvPool)
    })
  })

  describe('requireAdmin', () => {
    it('sends an allowlisted account without a session cookie to the admin sign-in', async () => {
      enable()
      h.signedIn = ADMIN
      await expect(requireAdmin()).rejects.toMatchObject({ url: '/admin/login' })
      expect(h.query).not.toHaveBeenCalled()
    })

    it('sends an allowlisted account with an expired or unknown session to the admin sign-in', async () => {
      enable()
      h.signedIn = ADMIN
      h.token = 'stale-token'
      h.query.mockResolvedValue({ rows: [] })
      const err = await requireAdmin().then(
        () => null,
        (e: unknown) => e,
      )
      expect(err).toBeInstanceOf(Redirect)
      expect(h.query).toHaveBeenCalledTimes(1)
    })

    it('admits an allowlisted account with a live admin session', async () => {
      enable()
      h.signedIn = ADMIN
      h.token = 'live-token'
      h.query.mockResolvedValue({ rows: [{ did: ADMIN }] })
      await expect(requireAdmin()).resolves.toMatchObject({ did: ADMIN })
    })
  })
})
