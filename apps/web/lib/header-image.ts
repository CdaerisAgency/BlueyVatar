/**
 * Header image processing (issue #289). One server pass for every header upload, after the file
 * checks and before the screening scan and the blob write:
 *  - the EXIF orientation is applied, then all metadata except the color profile is dropped (the
 *    same rule as avatars, lib/server-resize.ts);
 *  - the image is cropped to 3:1, at most 1500 by 500 pixels, and never enlarged. The owner picks the
 *    region in the drag cropper (a HeaderCrop, see header-crop.ts). Without one, the older top,
 *    middle, or bottom choice applies (cover fit, so nothing is stretched), middle by default;
 *  - it is re-encoded under 1,000,000 bytes (PNG when the upload was a PNG and it fits, else JPEG);
 *  - the lower part of the result is checked for text contrast, which decides whether the page
 *    draws the display name over the image (see `headerTextColor`).
 * Uses the same concurrency limiter settings as the avatar resize, so it adds no load beyond that cap.
 */
import sharp from 'sharp'
import { BusyError, MIN_TEXT_CONTRAST, TEXT_COLOR_CANDIDATES, contrastRatio, limitConcurrency, resizeLimitsFromEnv } from '@blueyvatar/core'
import { HEADER_ASPECT, HEADER_MAX_BYTES, HEADER_MAX_WIDTH, HEADER_MIN_WIDTH } from '@blueyvatar/core/profile-header'
import { BUSY_MESSAGE, MAX_INPUT_PIXELS } from './server-resize'
import { validateImageBytes, type Check, type ImageMime } from './records'
import { reportError } from './obs'
import { headerRectFromCrop, type HeaderCrop, type HeaderFocus } from './header-crop'

sharp.cache(false)
sharp.concurrency(1)

export const HEADER_MIN_HEIGHT = HEADER_MIN_WIDTH / HEADER_ASPECT
export const HEADER_TOO_SMALL = `Header images must be at least ${HEADER_MIN_WIDTH} by ${HEADER_MIN_HEIGHT} pixels. Choose a larger image.`
export const HEADER_TOO_BIG = 'The header image is still over 1 MB after resizing. Choose a simpler image or a smaller one.'

// The old top, middle, or bottom choice (PR #400) and the drag cropper's region both live in header-crop.ts.
export { HEADER_FOCUS, isHeaderFocus, type HeaderFocus } from './header-crop'

/** Share of the image height, measured from the bottom, where overlaid text sits. */
export const HEADER_TEXT_BAND = 0.4
/** The text band is split into BAND_COLS by BAND_ROWS areas. */
export const BAND_COLS = 16
export const BAND_ROWS = 4
/** Share of band areas that must reach the contrast ratio for text to go over the image. */
export const BAND_PASS_SHARE = 0.9

export type Rgb = readonly [number, number, number]
const toHex = ([r, g, b]: Rgb) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`

/**
 * The overlay text color for a header, or null when none is readable. A color qualifies when at least
 * BAND_PASS_SHARE of the areas of the text band reach MIN_TEXT_CONTRAST (4.5 to 1, WCAG AA) against it.
 * The qualifying color with the larger share wins. Null means the page draws the name below the image.
 */
export function headerTextColor(areas: readonly Rgb[]): string | null {
  if (areas.length === 0) return null
  let best: string | null = null
  let bestShare = 0
  for (const t of TEXT_COLOR_CANDIDATES) {
    const share = areas.filter((a) => contrastRatio(toHex(a), t) >= MIN_TEXT_CONTRAST).length / areas.length
    if (share >= BAND_PASS_SHARE && share > bestShare) {
      best = t
      bestShare = share
    }
  }
  return best
}

export type PreparedHeader = { bytes: Uint8Array; mime: ImageMime; width: number; height: number; textColor: string | null }

const POSITIONS: Record<HeaderFocus, string> = { top: 'top', center: 'centre', bottom: 'bottom' }
const JPEG_QUALITY_STEPS = [90, 82, 74, 66] as const
const SHRINK_STEPS = [1, 0.85, 0.7, 0.55] as const

/** Where to crop: the old top, middle, or bottom choice, or a 3:1 region from the drag cropper. */
export type HeaderCropChoice = HeaderFocus | HeaderCrop

async function processHeader(bytes: Uint8Array, mime: ImageMime, choice: HeaderCropChoice): Promise<Check<PreparedHeader>> {
  const open = () => sharp(Buffer.from(bytes), { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'warning' })
  const meta = await open().metadata()
  const swap = (meta.orientation ?? 1) >= 5
  const w = (swap ? meta.height : meta.width) ?? 0
  const h = (swap ? meta.width : meta.height) ?? 0
  if (w < HEADER_MIN_WIDTH || h < HEADER_MIN_HEIGHT) return { ok: false, error: HEADER_TOO_SMALL }
  // A cropper region is measured on the displayed image, so it is cut after rotate(), the same order
  // delivery uses for avatar crops. Its height is rounded down so it never runs past the bottom edge.
  const region = typeof choice === 'string' ? null : headerRectFromCrop(choice, w, h)
  const extract = region && { left: region.x, top: region.y, width: region.width, height: Math.floor(region.width / HEADER_ASPECT) }
  // The largest 3:1 area that fits both the region (or the image) and the 1500 by 500 limit.
  const fullWidth = extract ? Math.min(HEADER_MAX_WIDTH, extract.width) : Math.min(HEADER_MAX_WIDTH, w, h * HEADER_ASPECT)
  for (const f of SHRINK_STEPS) {
    const width = Math.max(HEADER_MIN_WIDTH, Math.round((fullWidth * f) / HEADER_ASPECT) * HEADER_ASPECT)
    const height = width / HEADER_ASPECT
    const base = () => {
      const img = open().rotate().keepIccProfile()
      if (extract) return img.extract(extract).resize({ width, height, fit: 'cover', position: 'centre' })
      return img.resize({ width, height, fit: 'cover', position: POSITIONS[choice as HeaderFocus] })
    }
    let out: { bytes: Buffer; mime: ImageMime } | null = null
    if (mime === 'image/png') {
      const png = await base().png({ compressionLevel: 9 }).toBuffer()
      if (png.byteLength <= HEADER_MAX_BYTES) out = { bytes: png, mime }
    }
    if (!out) {
      for (const quality of JPEG_QUALITY_STEPS) {
        // JPEG has no alpha: flatten transparent pixels onto white first.
        const jpg = await base().flatten({ background: '#fff' }).jpeg({ quality, mozjpeg: true }).toBuffer()
        if (jpg.byteLength <= HEADER_MAX_BYTES) {
          out = { bytes: jpg, mime: 'image/jpeg' }
          break
        }
      }
    }
    if (!out) continue
    const top = Math.round(height * (1 - HEADER_TEXT_BAND))
    const raw = await sharp(out.bytes)
      .flatten({ background: '#fff' })
      .extract({ left: 0, top, width, height: height - top })
      .resize(BAND_COLS, BAND_ROWS, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer()
    const areas: Rgb[] = []
    for (let i = 0; i + 2 < raw.length; i += 3) areas.push([raw[i]!, raw[i + 1]!, raw[i + 2]!])
    return { ok: true, value: { bytes: new Uint8Array(out.bytes), mime: out.mime, width, height, textColor: headerTextColor(areas) } }
  }
  return { ok: false, error: HEADER_TOO_BIG }
}

const limitedHeader = limitConcurrency(processHeader, resizeLimitsFromEnv(process.env, { maxConcurrent: 1, maxQueue: 4, queueWaitMs: 5000 }))

/** Validates the upload, then crops, resizes, strips metadata, and checks contrast. Never throws. */
export async function prepareHeader(bytes: Uint8Array, choice: HeaderCropChoice = 'center'): Promise<Check<PreparedHeader>> {
  const img = validateImageBytes(bytes)
  if (!img.ok) return img
  try {
    return await limitedHeader(bytes, img.value.mime, choice)
  } catch (err) {
    if (err instanceof BusyError) return { ok: false, error: BUSY_MESSAGE }
    reportError('header image processing failed', err)
    return { ok: false, error: 'The image could not be processed. Choose a different PNG or JPEG.' }
  }
}
