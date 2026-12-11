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

/** A pool whose only table answer is whether this reviewer logged a reveal for (case, cid). */
function poolWithReveal(revealed: boolean) {
  return { query: vi.fn(async () => ({ rowCount: revealed ? 1 : 0, rows: [] })) }
}

function request(): Request {
  return new Request(`https://bv.test/admin/cases/7/image?cid=${CID}`)
}

describe('reviewer images are served only after a logged reveal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    holdCase()
    vi.mocked(fetchReviewBlob).mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), type: 'image/png' } as never)
  })

  it('the image route answers 404 and reads no bytes when the reviewer has not revealed this image', async () => {
    vi.mocked(requireAdmin).mockResolvedValue({ did: REVIEWER, pool: poolWithReveal(false) } as never)
    const res = await GET(request(), { params: Promise.resolve({ id: '7' }) })
    expect(res.status).toBe(404)
    expect(fetchReviewBlob).not.toHaveBeenCalled()
  })

  it('the image route serves bytes once this reviewer has a reveal record for the case and CID', async () => {
    const pool = poolWithReveal(true)
    vi.mocked(requireAdmin).mockResolvedValue({ did: REVIEWER, pool } as never)
    const res = await GET(request(), { params: Promise.resolve({ id: '7' }) })
    expect(res.status).toBe(200)
    expect(fetchReviewBlob).toHaveBeenCalledWith('did:plc:owner', CID)
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('admin_actions'), [REVIEWER, 'reveal_image', 7, CID])
  })

  it('the page renders no image source before the reviewer reveals', () => {
    const html = renderToStaticMarkup(createElement(GuardedImage, {
      caseId: 7, cid: CID, rating: 'x', initialBlur: 20, initialGrayscale: false, backTo: '/admin/cases/7',
    }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('/image?cid=')
  })
})
