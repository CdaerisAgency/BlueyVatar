/** Pure helpers for /p/[handle]: link-preview metadata and the fields the page shows. */
import { GALLERY_MAX, cleanWallet, profileColors, sanitizeLanguages, sanitizeProfileLinks, sanitizeSocialLinks, type ProfileLink, type ProfileLanguage, type ProfileWallet } from '@blueyvatar/core'
import { apiContact, type PublicContact } from '@blueyvatar/core/profile-contact'
import { HEADER_TEXT_COLORS } from '@blueyvatar/core/profile-header'
import { defaultOgImage } from './site'
import { trimSlash } from './trim-slash'

export interface PublicProfile {
  did: string
  handle: string | null
  displayName: string | null
  description: string | null
  links?: unknown
  /** `variants` is absent on an older delivery service. */
  avatar: { url: string; variants?: unknown } | null
  jobTitle: string | null
  company: string | null
  location: string | null
  pronouns: string | null
  timezone?: string | null
  interests?: unknown
  languages?: unknown
  socialLinks?: unknown
  wallets?: unknown
  /** `#rrggbb` or null. Checked again by `pageColors` before it reaches a style attribute. */
  backgroundColor?: string | null
  gallery?: unknown
  header?: unknown
  contact?: unknown
  verifiedAccounts?: { platform: string; uri: string; hidden: boolean }[]
  atprotoApps?: unknown
}

/** Display size of the avatar picture in CSS px: the 380 px ring shows the image in 68% of it, capped by the viewport. */
export const AVATAR_SIZES = '(min-width: 420px) 258px, 68vw'

/**
 * The WebP srcset for the avatar, built only from the signed `/img` paths the delivery service
 * returned (the signing secret never leaves it). Null when the service sent no usable WebP variants.
 */
export function avatarWebpSrcSet(p: PublicProfile, base: string): string | null {
  const raw = p.avatar?.variants
  if (!Array.isArray(raw)) return null
  const parts: string[] = []
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue
    const { size, format, url } = v as Record<string, unknown>
    if (format !== 'webp' || typeof size !== 'number' || typeof url !== 'string' || !url.startsWith('/img/')) continue
    parts.push(`${trimSlash(base)}${url} ${size}w`)
  }
  return parts.length >= 1 ? parts.join(', ') : null
}

/** App names for the profile page. Only entries with a string name and an https URL count, and each app shows once. */
export function pageAtprotoApps(p: PublicProfile): string[] {
  if (!Array.isArray(p.atprotoApps)) return []
  const names: string[] = []
  for (const a of p.atprotoApps as unknown[]) {
    if (typeof a !== 'object' || a === null) continue
    const { name, url } = a as { name?: unknown; url?: unknown }
    if (typeof name !== 'string' || name.trim() === '' || name.length > 40 || typeof url !== 'string' || !/^https:\/\//.test(url)) continue
    if (!names.includes(name)) names.push(name)
    if (names.length >= 20) break
  }
  return names
}

/**
 * Background and text colors for the profile card. Null means the default palette: no color set,
 * a malformed value, or a color where neither dark nor white text reaches 4.5 to 1.
 */
export const pageColors = (p: PublicProfile): { background: string; text: string } | null => profileColors(p.backgroundColor)

/** Links come from the delivery JSON, but are checked again here so the page never renders a non-https href. */
export const pageLinks = (p: PublicProfile): ProfileLink[] => sanitizeProfileLinks(p.links)

export interface PageLink extends ProfileLink {
  /** True for links the owner typed into com.blueyvatar.profile. They never carry rel=me. */
  selfDeclared: boolean
}

/** Atproto links first, then the owner's social links, one entry per URL. Every URL is https. */
export function pageAllLinks(p: PublicProfile): PageLink[] {
  const seen = new Set<string>()
  const out: PageLink[] = []
  for (const [list, selfDeclared] of [[pageLinks(p), false], [sanitizeSocialLinks(p.socialLinks), true]] as const) {
    for (const l of list) {
      if (seen.has(l.url)) continue
      seen.add(l.url)
      out.push({ ...l, selfDeclared })
    }
  }
  return out
}

export interface PageLanguage extends ProfileLanguage {
  /** English name when the runtime knows the tag, else the tag. */
  name: string
}

export function pageLanguages(p: PublicProfile): PageLanguage[] {
  let names: Intl.DisplayNames | null = null
  try {
    names = new Intl.DisplayNames(['en'], { type: 'language' })
  } catch {
    // Runtime without language names: tags are shown as written.
    names = null
  }
  return sanitizeLanguages(p.languages).map((l) => {
    let name: string
    try {
      name = names?.of(l.tag) ?? l.tag
    } catch {
      // Invalid language tag: show it as written.
      name = l.tag
    }
    return { ...l, name }
  })
}

/** Wallets the delivery JSON lists are already opt-in; this checks the rules again. */
export function pageWallets(p: PublicProfile): ProfileWallet[] {
  if (!Array.isArray(p.wallets)) return []
  const out: ProfileWallet[] = []
  for (const w of (p.wallets as unknown[]).slice(0, 10)) {
    const c = cleanWallet(w && typeof w === 'object' ? { ...(w as object), visible: true } : null)
    if (c) out.push({ chain: c.chain, address: c.address, label: c.label, verified: false })
  }
  return out
}

export const pageInterests = (p: PublicProfile): string[] =>
  Array.isArray(p.interests) ? p.interests.filter((i): i is string => typeof i === 'string' && i.trim() !== '').slice(0, 20) : []

export interface GalleryImage { url: string; caption: string | null }

/**
 * Gallery images the page renders. Plus users only (the profile JSON already leaves the gallery
 * out for others, and this checks again). Only signed /img paths count, so a raw PDS URL never
 * renders. The cap is applied here too.
 */
export function pageGallery(p: PublicProfile, plus: boolean): GalleryImage[] {
  if (!plus || !Array.isArray(p.gallery)) return []
  const out: GalleryImage[] = []
  for (const g of p.gallery as unknown[]) {
    if (typeof g !== 'object' || g === null) continue
    const { url, caption } = g as { url?: unknown; caption?: unknown }
    if (typeof url !== 'string' || !url.startsWith('/img/')) continue
    out.push({ url, caption: typeof caption === 'string' && caption.trim() !== '' ? caption : null })
    if (out.length >= GALLERY_MAX) break
  }
  return out
}

export interface PageHeader {
  /** Signed /img path, 1500 by 500. */
  url: string
  alt: string
  /** `#1a1a1a` or `#ffffff` when the name is drawn over the image, else null. */
  textColor: string | null
}

/**
 * The header image the page renders (issue #289). Plus users only (the profile JSON already leaves it out for
 * others, and this checks again). Only a signed /img path counts, so a raw PDS URL never renders, and the text
 * color must be one of the two the contrast check can store.
 */
export function pageHeader(p: PublicProfile, plus: boolean): PageHeader | null {
  const h = p.header
  if (!plus || !h || typeof h !== 'object') return null
  const { url, alt, textColor } = h as { url?: unknown; alt?: unknown; textColor?: unknown }
  if (typeof url !== 'string' || !url.startsWith('/img/')) return null
  const color = typeof textColor === 'string' && (HEADER_TEXT_COLORS as readonly string[]).includes(textColor) ? textColor : null
  return { url, alt: typeof alt === 'string' ? alt : '', textColor: color }
}

/** Contact form and calendar links from the profile JSON. Email and phone come from lib/public-contact.ts. Only https counts. */
export const pageContactLinks = (p: PublicProfile): { contactFormUrl?: string; calendarUrl?: string } => apiContact(p.contact as Partial<PublicContact> | null) ?? {}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s)

/** Open Graph and Twitter card fields. `imageBase` is the public delivery origin, `canonical` the page's canonical URL, `siteBase` the public site origin for the default image. */
export function profileMetadata(p: PublicProfile, handle: string, imageBase: string, canonical?: string, siteBase?: string) {
  // `??` keeps an empty display name, and Next omits <title> for an empty string, so blanks fall through to the handle.
  const title = p.displayName?.trim() || p.handle?.trim() || handle.trim() || 'Profile'
  const description = clip(
    p.description?.trim() || [[p.jobTitle, p.company].filter(Boolean).join(', '), p.location].filter(Boolean).join(' | ') || `${title} on BlueyVatar`,
    200,
  )
  // Profiles without an avatar fall back to the site's default image.
  const images = p.avatar ? [`${trimSlash(imageBase)}${p.avatar.url}`] : [defaultOgImage(siteBase)]
  return {
    title,
    description,
    ...(canonical ? { alternates: { canonical } } : {}),
    openGraph: { title, description, type: 'profile' as const, siteName: 'BlueyVatar', ...(canonical ? { url: canonical } : {}), images },
    twitter: { card: 'summary' as const, title, description, images },
  }
}
