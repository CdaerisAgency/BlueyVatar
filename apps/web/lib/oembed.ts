/** oEmbed 1.0 for profile cards (issue #288). Pure helpers; the route is app/oembed/route.ts. */
import { CARD_HEIGHT, CARD_WIDTH } from './profile-card'
import { escapeMarkup as esc } from './escape'
import { trimSlash } from './trim-slash'

const OEMBED_PROVIDER = 'BlueyVatar'

/** Handle from a profile URL on this site: /p/{handle}, /p/{handle}/card, or /p/{handle}.card. Any other host or path gives null. */
export function handleFromProfileUrl(raw: string, siteBase: string): string | null {
  let u: URL
  let site: URL
  try {
    u = new URL(raw)
    site = new URL(siteBase)
  } catch {
    // Not a URL: there is no profile handle to read.
    return null
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.host.toLowerCase() !== site.host.toLowerCase()) return null
  const m = /^\/p\/([^/]+?)(?:\/card|\.card)?\/?$/.exec(u.pathname)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!) || null
  } catch {
    // Malformed percent-encoding: not a profile link.
    return null
  }
}

const cardUrl = (handle: string, siteBase: string, token?: string | null): string =>
  `${trimSlash(siteBase)}/p/${encodeURIComponent(handle)}/card${token ? `?token=${encodeURIComponent(token)}` : ''}`

/** The discovery URL for the <link rel="alternate" type="application/json+oembed"> on a profile page. */
export const oembedDiscoveryUrl = (handle: string, siteBase: string): string =>
  `${trimSlash(siteBase)}/oembed?url=${encodeURIComponent(`${trimSlash(siteBase)}/p/${encodeURIComponent(handle)}`)}&format=json`

export function oembedBody(o: { handle: string; title: string; siteBase: string; token?: string | null }) {
  const label = `${o.title} on ${OEMBED_PROVIDER}`
  return {
    version: '1.0' as const,
    type: 'rich' as const,
    provider_name: OEMBED_PROVIDER,
    provider_url: trimSlash(o.siteBase),
    title: o.title,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    cache_age: 300,
    html: `<iframe src="${esc(cardUrl(o.handle, o.siteBase, o.token))}" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" style="border:0;max-width:100%" loading="lazy" title="${esc(label)}"></iframe>`,
  }
}
