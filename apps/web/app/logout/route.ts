import { NextResponse } from 'next/server'
import { clearSessionCookie, currentSession, oauthClient } from '../../lib/auth'
import { PUBLIC_URL } from '../../lib/oauth'
import { siteUrl } from '../../lib/site'
import { getStore } from '../../lib/store'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  if (req.headers.get('origin') !== siteUrl()) return new NextResponse(null, { status: 403 })
  const s = await currentSession()
  // Both revokes are best effort: logout clears the cookie either way.
  if (s?.sid) await getStore().sessions.revoke(s.did, s.sid).catch(() => undefined)
  if (s) await (await oauthClient()).revoke(s.did).catch(() => undefined)
  await clearSessionCookie()
  return NextResponse.redirect(new URL('/', PUBLIC_URL), 303)
}
