/** Canonical site URL, robots rules, and page metadata helpers (issue #141). */
import { formatPrice, PRICING } from './pricing'

export const DEFAULT_SITE_URL = 'https://blueyvatar.com'

/**
 * Public origin of the site, no trailing slash. `raw` (PUBLIC_URL by default) overrides it; a value that is not an http(s) URL uses `fallback`.
 * Every canonical link, Open Graph URL, sitemap, and robots.txt URL is built from this. Prerendered pages call it during
 * `next build`, so the build needs the same PUBLIC_URL as the running app (the Dockerfile's PUBLIC_URL build arg, issue #419).
 */
export function siteUrl(raw: string | undefined = process.env.PUBLIC_URL, fallback = DEFAULT_SITE_URL): string {
  try {
    const u = new URL(raw || fallback)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback
    return u.origin
  } catch {
    return fallback
  }
}

/**
 * True when SITE_NOINDEX is exactly `true`. Staging sets it so every response carries `X-Robots-Tag: noindex` (issue #419).
 * Production and self-hosted sites leave it unset and stay indexable.
 */
export const siteNoindex = (raw: string | undefined = process.env.SITE_NOINDEX): boolean => raw === 'true'
export const NOINDEX_HEADER = ['x-robots-tag', 'noindex'] as const

export const absoluteUrl = (path: string, base: string = siteUrl()): string => `${base}${path.startsWith('/') ? path : `/${path}`}`

/** Default Open Graph image for the site and for profiles without an avatar. */
export const DEFAULT_OG_IMAGE_PATH = '/logo.jpg'
export const defaultOgImage = (base: string = siteUrl()): string => absoluteUrl(DEFAULT_OG_IMAGE_PATH, base)

/** Indexable static pages. The sitemap lists these. */
export const STATIC_PAGES = ['/', '/pricing', '/integrations', '/gravatar-alternative', '/migrate-from-gravatar', '/policy', '/privacy', '/accessibility', '/changelog', '/docs'] as const

export const ROBOTS_ALLOW = ['/', '/p/', '/a/', '/pricing', '/integrations', '/gravatar-alternative', '/migrate-from-gravatar', '/policy', '/privacy', '/accessibility', '/changelog', '/docs'] as const
export const ROBOTS_DISALLOW = ['/account', '/oauth', '/login', '/logout', '/report', '/api', '/admin'] as const

/** Metadata for a static page: canonical URL plus Open Graph and Twitter fields with the default image. */
export function pageMetadata(path: string, title: string, description: string, base: string = siteUrl()) {
  const url = absoluteUrl(path, base)
  const images = [defaultOgImage(base)]
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: 'BlueyVatar', type: 'website' as const, images },
    twitter: { card: 'summary' as const, title, description, images },
  }
}

/** Search description for /pricing, built from the same table the page renders. */
export function pricingDescription(): string {
  const tiers = PRICING.map((t) => `${t.name} ${formatPrice(t.amount)}${t.per ? `/${t.per}` : ''}`).join(', ')
  return `BlueyVatar pricing: ${tiers}. Being seen is always free.`
}
