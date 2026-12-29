import { requireAdmin } from '../../../../../lib/admin/guard'
import { fetchReviewBlob } from '../../../../../lib/admin/blob'
import { revealImage } from '../../../../../lib/admin/wellness'

export const dynamic = 'force-dynamic'

const none = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })

/**
 * The image of a case, for the reviewer who holds it. Each request logs a reveal before the bytes are fetched. Answers 404 for
 * child-safety cases (never shown), for anyone who does not hold the lock, and for a CID that is not an image of the account.
 * Never cached.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { actor, pool } = await requireAdmin()
  const id = Number((await params).id)
  const cid = new URL(req.url).searchParams.get('cid') ?? ''
  if (!Number.isSafeInteger(id) || !/^[A-Za-z0-9]{10,200}$/.test(cid)) return none()
  const blob = await revealImage(pool, actor, id, cid, fetchReviewBlob)
  if (!blob) return none()
  return new Response(blob.bytes as BodyInit, {
    headers: {
      'content-type': blob.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox", 'x-robots-tag': 'noindex',
    },
  })
}
