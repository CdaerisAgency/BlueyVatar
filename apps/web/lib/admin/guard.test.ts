import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Redirect } from '../testing/next-redirect'
import { adminActor } from './config'
import { requireAdmin, requireOwner } from './guard'
import type { AdminSession } from './session'

const h = vi.hoisted(() => ({
  token: undefined as string | undefined,
  readAdminSession: vi.fn(),
}))

vi.mock('next/navigation', () => import('../testing/next-redirect'))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bv_admin' && h.token ? { value: h.token } : undefined) }),
}))
vi.mock('./session', () => ({ readAdminSession: h.readAdminSession }))

const notFoundMessage = 'NEXT_NOT_FOUND'

// The pool cache lives on globalThis; the test swaps it in and out. Declared once so the cast is not repeated.
const poolCache = globalThis as { __bvPool?: unknown }

const session = (role: AdminSession['role']): AdminSession => ({
  id: 7,
  email: 'admin@example.test',
  role,
  childSafety: false,
  steppedUpAt: new Date(),
})

describe('admin guard', () => {
  const savedDb = process.env.DATABASE_URL
  const savedPool = poolCache.__bvPool

  beforeEach(() => {
    h.token = undefined
    h.readAdminSession.mockReset()
    h.readAdminSession.mockResolvedValue(null)
    process.env.DATABASE_URL = 'postgres://unused/admin-guard'
    poolCache.__bvPool = { query: vi.fn() }
  })

  afterEach(() => {
    if (savedDb === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = savedDb
    poolCache.__bvPool = savedPool
  })

  describe('requireAdmin', () => {
    it('answers not-found when no database is configured', async () => {
      delete process.env.DATABASE_URL
      poolCache.__bvPool = undefined
      await expect(requireAdmin()).rejects.toThrow(notFoundMessage)
      expect(h.readAdminSession).not.toHaveBeenCalled()
    })

    it('sends a visitor without a session cookie to the admin sign-in', async () => {
      await expect(requireAdmin()).rejects.toMatchObject({ url: '/admin/login' })
    })

    it('sends a request with an expired or unknown session to the admin sign-in', async () => {
      h.token = 'stale-token'
      const err = await requireAdmin().then(
        () => null,
        (e: unknown) => e,
      )
      expect(err).toBeInstanceOf(Redirect)
      expect(h.readAdminSession).toHaveBeenCalledWith(expect.anything(), 'stale-token')
    })

    it('admits a live session and names the actor for the account', async () => {
      h.token = 'live-token'
      const admin = session('admin')
      h.readAdminSession.mockResolvedValue(admin)
      await expect(requireAdmin()).resolves.toMatchObject({ actor: adminActor(7), admin })
    })
  })

  describe('requireOwner', () => {
    it('answers not-found to an admin who is not an owner', async () => {
      h.token = 'live-token'
      h.readAdminSession.mockResolvedValue(session('admin'))
      await expect(requireOwner()).rejects.toThrow(notFoundMessage)
    })

    it('admits an owner', async () => {
      h.token = 'live-token'
      h.readAdminSession.mockResolvedValue(session('owner'))
      await expect(requireOwner()).resolves.toMatchObject({ admin: { role: 'owner' } })
    })
  })
})
