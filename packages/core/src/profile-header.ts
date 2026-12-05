/**
 * Header image on com.blueyvatar.profile (issue #289).
 *
 * The record holds `headerImage`: a PNG or JPEG blob that is already 3:1 and at most 1500 by 500
 * pixels and 1,000,000 bytes (the web app crops, resizes, strips metadata, and screens it before
 * the upload), required alt text, optional self-labels (the same rating rules as avatars), and
 * optional `textColor`, the overlay text color that passed the contrast check at upload.
 * Delivery serves it as `/img/{did}/{cid}/{sig}/h{width}.{ext}` (width 500, 1000, or 1500, height
 * one third of it). Import by subpath: `@blueyvatar/core/profile-header`.
 */
import { imageSig } from './sign.js'
import { CANONICAL_QUALITY, snapQuality } from './resolve.js'
import { selfLabelValues } from './adapters.js'
import { ratingFromLabels, type Rating } from './ratings.js'

export const HEADER_ASPECT = 3
export const HEADER_MAX_WIDTH = 1500
export const HEADER_MAX_HEIGHT = 500
export const HEADER_MIN_WIDTH = 600
export const HEADER_MAX_BYTES = 1_000_000
export const HEADER_ALT_MAX = 300
/** Widths `/img` serves for a header. Height is width / 3. */
export const HEADER_WIDTHS = [500, 1000, 1500] as const
export const HEADER_FILE_RE = /^h(\d{3,4})(?:-q(\d{1,3}))?\.(png|jpeg|webp)$/
/** Overlay text colors the upload check can store. Mirrors TEXT_COLOR_CANDIDATES in color.ts. */
export const HEADER_TEXT_COLORS = ['#1a1a1a', '#ffffff'] as const

export type HeaderFormat = 'png' | 'jpeg' | 'webp'

export function snapHeaderWidth(width: number): number {
  return HEADER_WIDTHS.find((w) => w >= width) ?? HEADER_WIDTHS[HEADER_WIDTHS.length - 1]!
}

/** Canonical header file name: snapped width, quality only for JPEG and WebP when not the default. */
export function headerFile(width: number, ext: HeaderFormat, quality?: number): string {
  const q = quality === undefined || ext === 'png' ? CANONICAL_QUALITY : snapQuality(quality)
  return `h${snapHeaderWidth(width)}${q === CANONICAL_QUALITY ? '' : `-q${q}`}.${ext}`
}

export function headerImagePath(secret: string, did: string, cid: string, width: number, ext: HeaderFormat, quality?: number, scope = ''): string {
  const file = headerFile(width, ext, quality)
  return `/img/${encodeURIComponent(did)}/${cid}/${imageSig(secret, did, cid, file, scope)}/${file}`
}

/** Width, quality, and format from a header file name, or null when it is not one. */
export function parseHeaderFile(file: string): { width: number; quality: number | undefined; format: HeaderFormat } | null {
  const m = HEADER_FILE_RE.exec(file)
  if (!m) return null
  return { width: Number(m[1]), quality: m[2] ? Number(m[2]) : undefined, format: m[3] as HeaderFormat }
}

export interface ProfileHeader {
  cid: string
  alt: string
  rating: Rating
  /** `#1a1a1a` or `#ffffff` when overlay text passed the contrast check, else null (text goes below the image). */
  textColor: string | null
}

/** The header from a raw profile record, or null when absent or malformed. */
export function profileHeader(record: { headerImage?: unknown } | null | undefined): ProfileHeader | null {
  const h = record?.headerImage
  if (!h || typeof h !== 'object') return null
  const { image, alt, labels, textColor } = h as { image?: { ref?: { $link?: unknown } }; alt?: unknown; labels?: unknown; textColor?: unknown }
  const cid = image?.ref?.$link
  if (typeof cid !== 'string' || !/^[a-z0-9]{10,100}$/.test(cid)) return null
  const color = typeof textColor === 'string' && (HEADER_TEXT_COLORS as readonly string[]).includes(textColor) ? textColor : null
  return { cid, alt: typeof alt === 'string' ? alt.trim() : '', rating: ratingFromLabels(selfLabelValues(labels)), textColor: color }
}
