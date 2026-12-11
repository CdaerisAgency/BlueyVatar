import { handleFromProfileUrl, oembedBody } from '../../lib/oembed'
import { loadCardProfile } from '../../lib/profile-card'
import { siteUrl } from '../../lib/site'
import { deliveryBase } from '../../lib/delivery-base'

const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', ...extra },
  })

/**
 * oEmbed 1.0 provider for profile cards (issue #288). Only profile URLs on this site are accepted.
 * A profile that is unknown, hidden, or restricted answers 404, using the same delivery check as /p/{handle}.
 */
export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams
  const format = (q.get('format') ?? 'json').toLowerCase()
  if (format !== 'json') return json({ error: 'Only format=json is supported' }, 501)
  const target = q.get('url')
  if (!target) return json({ error: 'The url parameter is required' }, 400)
  const site = siteUrl()
  const handle = handleFromProfileUrl(target, site)
  if (!handle) return json({ error: 'Not found' }, 404)
  const load = await loadCardProfile(handle, { deliveryUrl: deliveryBase() })
  if (load.kind === 'busy') return json({ error: 'Try again soon' }, 503, { 'retry-after': '30' })
  if (load.kind === 'error') return json({ error: 'The profile could not be loaded' }, 502)
  if (load.kind !== 'ok') return json({ error: 'Not found' }, 404)
  const p = load.profile
  const resolved = p.handle ?? handle
  const body = oembedBody({ handle: resolved, title: p.displayName?.trim() || resolved, siteBase: site, token: q.get('token') })
  return json(body, 200, { 'cache-control': 'public, max-age=300' })
}
