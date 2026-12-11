import { NextResponse } from 'next/server'
import { currentViewer } from '../../../lib/viewer'
import { publicDeliveryBase } from '../../../lib/avatar-preview'
import { reportError } from '../../../lib/obs'
import { viewerPayload } from '../../../lib/viewer-core'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/**
 * Who is signed in, for the header and footer. Public pages are static, so they ask after load. Never cached.
 * When the session lookup fails the answer is 503, not "signed out": the browser retries instead of showing a
 * signed-in person the Sign in link until the next page load (#424).
 */
export async function GET() {
  let viewer: Awaited<ReturnType<typeof currentViewer>>
  try {
    viewer = await currentViewer()
  } catch (err) {
    reportError('viewer lookup failed', err)
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  }
  return NextResponse.json(viewerPayload(viewer, publicDeliveryBase()), { headers: NO_STORE })
}
