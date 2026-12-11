import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../../app/admin/cases/[id]/image/route'
import { GuardedImage } from '../../app/admin/GuardedImage'
import { fetchReviewBlob } from './blob'
import { getCase } from './review-queue'
import { requireAdmin } from './guard'

vi.mock('./guard', () => ({ requireAdmin: vi.fn() }))
vi.mock('./blob', () => ({ fetchReviewBlob: vi.fn() }))
vi.mock('./review-queue', () => ({ getCase: vi.fn() }))
vi.mock('../../app/admin/actions', () => ({ revealAction: vi.fn(), saveWellnessAction: vi.fn() }))

const REVIEWER = 'did:plc:reviewer'
const CID = 'bafkreiexamplecid123'

function holdCase() {
  vi.mocked(getCase).mockResolvedValue({
    id: 7, child_safety: false, locked_by: REVIEWER, locked_until: new Date(Date.now() + 60_000), subject_did: 'did:plc:owner', subject_cid: CID,
  } as never)
}

/** A pool that accepts the audit insert (`RETURNING id`). */
function auditPool() {
  return { query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rowCount: 1, rows: [{ id: 1 }] })) }
}

function request(): Request {
  return new Request(`https://bv.test/admin/cases/7/image?cid=${CID}`)
}

const AUDIT_INSERT = 'INSERT INTO admin_actions'

describe('reviewer images: every view is logged before bytes are read', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    holdCase()
    vi.mocked(fetchReviewBlob).mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), type: 'image/png' } as never)
  })

  it('answers 404, logs nothing, and reads no bytes for a reviewer who does not hold the case', async () => {
    const pool = auditPool()
    vi.mocked(requireAdmin).mockResolvedValue({ did: 'did:plc:someoneelse', pool } as never)
    const res = await GET(request(), { params: Promise.resolve({ id: '7' }) })
    expect(res.status).toBe(404)
    expect(fetchReviewBlob).not.toHaveBeenCalled()
    expect(pool.query.mock.calls.filter(([sql]) => sql.includes(AUDIT_INSERT))).toHaveLength(0)
  })

  it('answers 404 for a child-safety case even for the lock holder', async () => {
    vi.mocked(getCase).mockResolvedValue({
      id: 7, child_safety: true, locked_by: REVIEWER, locked_until: new Date(Date.now() + 60_000), subject_did: 'did:plc:owner', subject_cid: CID,
    } as never)
    const pool = auditPool()
    vi.mocked(requireAdmin).mockResolvedValue({ did: REVIEWER, pool } as never)
    const res = await GET(request(), { params: Promise.resolve({ id: '7' }) })
    expect(res.status).toBe(404)
    expect(fetchReviewBlob).not.toHaveBeenCalled()
  })

  it('logs a reveal for each view, before the bytes are fetched, then serves them uncached', async () => {
    const pool = auditPool()
    vi.mocked(requireAdmin).mockResolvedValue({ did: REVIEWER, pool } as never)
    for (let i = 0; i < 2; i++) {
      const res = await GET(request(), { params: Promise.resolve({ id: '7' }) })
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
    const logged = pool.query.mock.calls.filter(([sql]) => sql.includes(AUDIT_INSERT))
    expect(logged).toHaveLength(2)
    expect(logged[0]![1]).toEqual(expect.arrayContaining([REVIEWER, 'reveal_image', 'did:plc:owner', CID]))
    const firstInsert = pool.query.mock.invocationCallOrder[pool.query.mock.calls.indexOf(logged[0]!)]!
    expect(firstInsert).toBeLessThan(vi.mocked(fetchReviewBlob).mock.invocationCallOrder[0]!)
  })

  it('the page renders no image source before the reviewer reveals', () => {
    const html = renderToStaticMarkup(createElement(GuardedImage, {
      caseId: 7, cid: CID, rating: 'x', initialBlur: 20, initialGrayscale: false, backTo: '/admin/cases/7',
    }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('/image?cid=')
  })
})
