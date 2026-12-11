/**
 * The embeddable profile card (issue #288): a 415 by 228 HTML document for iframes.
 * The profile comes from delivery's /profile/{id}, so hidden, restricted, visibility and rating rules
 * (and the cross-origin plan check hovercards use) stay in one place. Nothing here repeats them.
 */
import { applyHiddenSections } from '@blueyvatar/core/profile-sections'
import { pageAllLinks, pageColors, type PublicProfile } from './profile-page'
import { escapeMarkup as esc } from './escape'
import { trimSlash } from './trim-slash'

export const CARD_WIDTH = 415
export const CARD_HEIGHT = 228
const MAX_LINKS = 3
const BIO_MAX = 160
const IFRAME_DESTS = new Set(['iframe', 'frame', 'embed', 'object'])

/**
 * The origin of the site that embeds the card, or undefined when the request is not a cross-site embed
 * (direct visit, same site, or a server). Delivery only applies its cross-origin plan check to requests
 * that carry an Origin, so web forwards this value as one. A cross-site frame that hides its Referer
 * answers "null", which delivery treats as cross-origin and checks against the plan (fail closed).
 */
export function embedderOrigin(headers: Headers, ownHosts: readonly (string | null | undefined)[]): string | undefined {
  const dest = headers.get('sec-fetch-dest')
  if (dest && !IFRAME_DESTS.has(dest)) return undefined
  const own = new Set(ownHosts.filter((h): h is string => !!h).map((h) => h.toLowerCase()))
  const referer = headers.get('referer')
  if (referer) {
    try {
      const u = new URL(referer)
      return own.has(u.host.toLowerCase()) ? undefined : u.origin
    } catch {
      /* malformed Referer: fall through to the fetch metadata */
    }
  }
  const site = headers.get('sec-fetch-site')
  return site === 'cross-site' || site === 'same-site' ? 'null' : undefined
}

export type CardLoad =
  | { kind: 'ok'; profile: PublicProfile }
  | { kind: 'not_found' }
  | { kind: 'forbidden'; message: string }
  | { kind: 'busy' }
  | { kind: 'error' }

export interface LoadOptions {
  deliveryUrl: string
  /** Publishable key from the card URL's ?token=. */
  token?: string | null
  /** From embedderOrigin. */
  embedder?: string
  fetchImpl?: typeof fetch
}

/** Reads the public profile the way /p/{handle} does, including the second pass that drops hidden sections. */
export async function loadCardProfile(handle: string, o: LoadOptions): Promise<CardLoad> {
  const token = o.token && o.token.length <= 200 ? o.token : null
  const url = `${trimSlash(o.deliveryUrl)}/profile/${encodeURIComponent(handle)}${token ? `?token=${encodeURIComponent(token)}` : ''}`
  // A gated answer depends on the caller, so it never joins the shared cache.
  const init = (o.embedder || token ? { cache: 'no-store', headers: o.embedder ? { origin: o.embedder } : {} } : { next: { revalidate: 300 } }) as RequestInit
  let res: Response
  try {
    res = await (o.fetchImpl ?? fetch)(url, init)
  } catch {
    return { kind: 'error' }
  }
  if (res.ok) {
    try {
      return { kind: 'ok', profile: applyHiddenSections(await res.json()) as unknown as PublicProfile }
    } catch {
      return { kind: 'error' }
    }
  }
  const code = await res.json().then((b: { error?: { code?: string } }) => b?.error?.code, () => undefined)
  if (res.status === 403 && (code === 'tier_required' || code === 'origin_not_allowed')) {
    return { kind: 'forbidden', message: code === 'tier_required' ? 'Embedding this card needs a plan that includes profile embeds.' : 'This site is not on the key\'s domain list.' }
  }
  if (res.status === 401 || res.status === 402) return { kind: 'forbidden', message: 'The key in this card URL is not valid.' }
  if (res.status === 429) return { kind: 'busy' }
  // 400, 404, and a restricted profile (403 access_denied) all read as "not found", as on /p/{handle}.
  if (res.status === 400 || res.status === 404 || res.status === 403) return { kind: 'not_found' }
  return { kind: 'error' }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s)

const CSS = `
html,body{margin:0;padding:0}
body{width:${CARD_WIDTH}px;height:${CARD_HEIGHT}px;overflow:hidden;font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{box-sizing:border-box;width:${CARD_WIDTH}px;height:${CARD_HEIGHT}px;padding:16px;display:flex;gap:14px;box-shadow:inset 0 0 0 1px rgba(128,128,128,.4)}
.avatar{width:96px;height:96px;border-radius:50%;object-fit:cover;flex:none;background:rgba(128,128,128,.25)}
.body{min-width:0;flex:1;display:flex;flex-direction:column}
h1{margin:0;font-size:18px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.handle{margin:2px 0 0;font-size:13px;opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bio{margin:8px 0 0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.links{margin:auto 0 0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:2px 12px;max-height:2.8em;overflow:hidden;font-size:13px}
.links li{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
a{color:inherit;text-decoration:underline}
.msg{align-items:center;justify-content:center;text-align:center;flex-direction:column;gap:0}
.msg h1{white-space:normal}
`.replace(/\n/g, '')

const doc = (title: string, bg: string, fg: string, inner: string, cls = 'card') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body style="background:${bg};color:${fg}"><main class="${cls}">${inner}</main></body></html>`

export interface CardRenderOptions {
  /** Public delivery origin the browser can reach, for the avatar. */
  deliveryBase: string
  /** The profile page on the site, for the "Profile" link. */
  profileUrl: string
}

/** Avatar, display name, short bio, and up to three links. Wallets, location, and contact details never appear. */
export function renderCard(p: PublicProfile, o: CardRenderOptions): string {
  const name = p.displayName?.trim() || p.handle?.trim() || 'Profile'
  const bio = clip((p.description ?? '').replace(/\s+/g, ' ').trim(), BIO_MAX)
  const colors = pageColors(p)
  const links = pageAllLinks(p).slice(0, MAX_LINKS)
  const anchor = (href: string, label: string, rel: string) => `<li><a href="${esc(href)}" target="_blank" rel="${rel}">${esc(label)}</a></li>`
  const items = [
    ...links.map((l) => anchor(l.url, l.label, l.selfDeclared ? 'nofollow noopener noreferrer ugc' : 'me nofollow noopener noreferrer')),
    anchor(o.profileUrl, 'Profile', 'noopener'),
  ].join('')
  const avatar = p.avatar
    ? `<img class="avatar" src="${esc(`${trimSlash(o.deliveryBase)}${p.avatar.url}`)}" alt="" width="96" height="96" referrerpolicy="no-referrer">`
    : '<span class="avatar" aria-hidden="true"></span>'
  const inner = `${avatar}<div class="body"><h1>${esc(name)}</h1>${p.handle ? `<p class="handle">@${esc(p.handle)}</p>` : ''}${bio ? `<p class="bio">${esc(bio)}</p>` : ''}<ul class="links" aria-label="Links">${items}</ul></div>`
  return doc(name, colors?.background ?? '#ffffff', colors?.text ?? '#1a1a1a', inner)
}

/** Same size as the card, for every case where the profile is not shown. */
export function renderCardMessage(title: string, text: string): string {
  return doc(title, '#ffffff', '#1a1a1a', `<h1>${esc(title)}</h1><p class="bio">${esc(text)}</p>`, 'card msg')
}

export const CARD_STATUS = { not_found: 404, forbidden: 403, busy: 503, error: 502 } as const

export function renderCardFor(load: CardLoad, o: CardRenderOptions): string {
  switch (load.kind) {
    case 'ok': return renderCard(load.profile, o)
    case 'not_found': return renderCardMessage('Profile not found', 'There is no public profile here.')
    case 'forbidden': return renderCardMessage('Card not available', load.message)
    case 'busy': return renderCardMessage('Try again soon', 'This card is busy right now.')
    case 'error': return renderCardMessage('Card unavailable', 'The profile could not be loaded.')
  }
}

/**
 * The only response in the app that allows other sites to frame it. No X-Frame-Options header is sent,
 * and the rest of the policy keeps the document to its own inline styles and the delivery origin's images.
 */
export function cardHeaders(deliveryBase: string): Record<string, string> {
  let img = ''
  try {
    img = new URL(deliveryBase).origin
  } catch {
    /* no valid delivery origin: no images */
  }
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; img-src ${img || "'none'"}; base-uri 'none'; form-action 'none'; frame-ancestors *`,
    'cache-control': 'private, no-store',
    vary: 'Referer, Sec-Fetch-Site, Sec-Fetch-Dest',
    'x-robots-tag': 'noindex',
    'x-content-type-options': 'nosniff',
  }
}
