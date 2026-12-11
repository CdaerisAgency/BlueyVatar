import { NextResponse } from 'next/server'
import { currentDid } from '../../../lib/auth'
import { feedbackConfig, MAX_REQUEST_BYTES } from '../../../lib/bug-report'
import { readBodyCapped, runBugReport } from '../../../lib/bug-report-run'
import { attachIssue, deleteScreenshot, saveScreenshot } from '../../../lib/bug-report-screenshot'
import { reportError } from '../../../lib/obs'
import { limitedResult } from '../../../lib/rate-guard'
import { siteUrl } from '../../../lib/site'
import { getPool } from '../../../lib/pool'
import { resolveHandle } from '../../../lib/viewer'

export const dynamic = 'force-dynamic'

const noStore = { 'Cache-Control': 'no-store' }

/** Tells the button whether to show: reports need the GitHub token, and the dialog needs to know if someone is signed in. Never cached, and never says anything about the token. */
export async function GET() {
  // An unreadable session counts as signed out.
  const signedIn = (await currentDid().catch(() => null)) !== null
  return NextResponse.json({ available: feedbackConfig() !== null, signedIn }, { headers: noStore })
}

/** Files a GitHub issue for a signed-in account. The token stays on the server. */
export async function POST(req: Request) {
  const origin = req.headers.get('origin')
  if (origin !== siteUrl() || !(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ ok: false, error: 'The report was not understood.' }, { status: 400, headers: noStore })
  }
  // An unreadable session counts as signed out, so the body is not read.
  const did = await currentDid().catch(() => null)
  // The body is read only for a signed-in account, and never past the cap.
  const raw = did ? await readBodyCapped(req, MAX_REQUEST_BYTES) : ''
  if (raw === null) return NextResponse.json({ ok: false, error: 'That report is too large.' }, { status: 413, headers: noStore })
  const pool = getPool()
  const out = await runBugReport(raw, {
    did,
    config: feedbackConfig(),
    limited: async () => {
      const r = await limitedResult(['bugReport.did', 'bugReport.ip'], did)
      return r.ok ? null : r.retryAfterSec
    },
    handleFor: resolveHandle,
    version: process.env.SENTRY_RELEASE ?? process.env.FLY_IMAGE_REF ?? null,
    fetchImpl: fetch,
    screenshots: pool ? { save: (d, img) => saveScreenshot(pool, d, img), discard: (id) => deleteScreenshot(pool, id), attach: (id, n) => attachIssue(pool, id, n), baseUrl: siteUrl() } : null,
    report: (err) => reportError('bug report failed', err),
  })
  const headers: Record<string, string> = { ...noStore }
  if (out.status === 429 && out.retryAfterSec) headers['Retry-After'] = String(out.retryAfterSec)
  return NextResponse.json(out.body, { status: out.status, headers })
}
