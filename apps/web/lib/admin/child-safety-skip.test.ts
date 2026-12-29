import { beforeEach, describe, expect, it, vi } from 'vitest'
import { skipCaseAction } from '../../app/admin/actions'
import { getCase } from './review-queue'
import { nextCase as nextCaseMock, skipCase } from './review-locks'
import { adminActor } from './config'

// next/navigation's redirect() throws; the action's `to()` helper relies on that.
const h = vi.hoisted(() => {
  class Nav extends Error {
    url: string
    constructor(url: string) {
      super('NEXT_REDIRECT')
      this.url = url
    }
  }
  return { Nav, requireAdmin: vi.fn() }
})

vi.mock('next/navigation', () => ({
  redirect: (url: string): never => {
    throw new h.Nav(url)
  },
}))
vi.mock('./guard', () => ({ requireAdmin: h.requireAdmin, requireOwner: vi.fn(), adminToken: vi.fn(), clearAdminCookie: vi.fn(), setAdminCookie: vi.fn() }))
vi.mock('./review-locks', async (orig) => ({ ...(await orig<typeof import('./review-locks')>()), skipCase: vi.fn(), nextCase: vi.fn(), releaseCase: vi.fn() }))
vi.mock('./review-queue', () => ({ getCase: vi.fn(), isQueue: vi.fn(), openManualCase: vi.fn() }))
vi.mock('./case-actions', () => ({ CASE_ACTIONS: [], performCaseAction: vi.fn(), recordNotice: vi.fn() }))
vi.mock('./wellness', () => ({ logReveal: vi.fn(), saveWellness: vi.fn() }))
vi.mock('./moderation', () => ({ DID_RE: /^did:/ }))
vi.mock('./followup', () => ({ notifyReporters: vi.fn() }))
vi.mock('./session', () => ({ createAdminSession: vi.fn(), revokeAdminSession: vi.fn() }))
vi.mock('../oauth', () => ({ PUBLIC_URL: 'https://bv.test' }))
vi.mock('../notify', () => ({ getNotifier: vi.fn() }))
vi.mock('../cache-purge', () => ({ purgeImagePrefixes: vi.fn() }))
vi.mock('../rate-guard', () => ({ failed: vi.fn(), limited: vi.fn(), lockedOut: vi.fn() }))

const CLEARED = { id: 1, email: 'cleared@example.test', role: 'admin' as const, childSafety: true, steppedUpAt: new Date() }
const UNCLEARED = { id: 2, email: 'uncleared@example.test', role: 'admin' as const, childSafety: false, steppedUpAt: new Date() }

function caseForm(id: number): FormData {
  const f = new FormData()
  f.set('case', String(id))
  return f
}

async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (err) {
    if (err instanceof h.Nav) return err.url
    throw err
  }
  throw new Error('expected a redirect')
}

describe('child-safety cases stay behind clearance on every entry point', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getCase).mockResolvedValue({ id: 7, status: 'unreviewed', child_safety: true } as never)
    vi.mocked(nextCaseMock).mockResolvedValue(9)
  })

  it('an uncleared admin cannot skip a child-safety case or be locked onto the next one', async () => {
    h.requireAdmin.mockResolvedValue({ actor: adminActor(UNCLEARED.id), admin: UNCLEARED, pool: {} })
    const url = await redirectOf(skipCaseAction(caseForm(7)))
    expect(url).toBe('/admin?msg=Case%20not%20found.')
    expect(skipCase).not.toHaveBeenCalled()
    expect(nextCaseMock).not.toHaveBeenCalled()
  })

  it('a cleared admin skipping a child-safety case moves to the next restricted case', async () => {
    h.requireAdmin.mockResolvedValue({ actor: adminActor(CLEARED.id), admin: CLEARED, pool: {} })
    const url = await redirectOf(skipCaseAction(caseForm(7)))
    expect(skipCase).toHaveBeenCalledOnce()
    expect(nextCaseMock).toHaveBeenCalledWith(expect.anything(), 'child_safety', CLEARED)
    expect(url).toBe('/admin/cases/9')
  })

  it('nextCase never hands an uncleared actor a child-safety case, without touching the database', async () => {
    const real = await vi.importActual<typeof import('./review-locks')>('./review-locks')
    const pool = { connect: vi.fn(), query: vi.fn() }
    const id = await real.nextCase(pool as never, 'child_safety', UNCLEARED)
    expect(id).toBeNull()
    expect(pool.connect).not.toHaveBeenCalled()
    expect(pool.query).not.toHaveBeenCalled()
  })
})
