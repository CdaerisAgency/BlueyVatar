// Header image crop math (issue #289). Pure functions, no DOM and no image decoder, so the browser
// cropper and the server share them and the rules are unit tested.
//
// The crop is a 3:1 region of the upload, measured on the image as displayed (EXIF orientation
// applied, which is what the browser decodes and what sharp's rotate() produces). In source pixels
// it is { x, y, width }; the height is always width / 3. On the wire (form fields) each value is an
// integer in 1/10000 of the image, the same units as the avatar crop (`@blueyvatar/core/crop`):
// x of the width, y of the height, width of the width.
//
// Zoom 1 is the largest 3:1 region that fits the image. Zoom is capped so the region stays at least
// HEADER_MIN_WIDTH (600) source pixels wide, because the header is never enlarged and must be at
// least 600 by 200.

import { CROP_SCALE } from '@blueyvatar/core/crop'
// Client-safe imports only: core/crop is pure, and profile-limits mirrors the core header constants
// (core/profile-header pulls in node:crypto through sign.ts).
import { HEADER_ASPECT, HEADER_MIN_WIDTH } from './profile-limits'

export type HeaderRect = { x: number; y: number; width: number }
/** Crop as sent in the form: integers in 1/10000 of the image. */
export type HeaderCrop = { x: number; y: number; width: number }

/** The old top, middle, or bottom choice from the first header editor (PR #400). Still accepted. */
export const HEADER_FOCUS = ['top', 'center', 'bottom'] as const
export type HeaderFocus = (typeof HEADER_FOCUS)[number]
export const isHeaderFocus = (v: unknown): v is HeaderFocus => (HEADER_FOCUS as readonly unknown[]).includes(v)

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

export const rectHeight = (r: HeaderRect) => r.width / HEADER_ASPECT

/** Width of the largest 3:1 region of a w by h image. */
export const fullHeaderWidth = (w: number, h: number) => Math.min(w, h * HEADER_ASPECT)

/** Narrowest region allowed: 600 source pixels, or the whole 3:1 width when the image is smaller. */
export const minHeaderWidth = (w: number, h: number) => Math.min(HEADER_MIN_WIDTH, fullHeaderWidth(w, h))

/** Largest zoom: the region at its narrowest. Never below 1. */
export const maxHeaderZoom = (w: number, h: number) => Math.max(1, fullHeaderWidth(w, h) / minHeaderWidth(w, h))

/** Keeps a region 3:1 and inside the image, with its width between the minimum and the full 3:1 width. Whole pixels. */
export function clampHeaderRect(r: HeaderRect, w: number, h: number): HeaderRect {
  const full = fullHeaderWidth(w, h)
  const width = clamp(Math.round(r.width), Math.round(minHeaderWidth(w, h)), Math.floor(full))
  const height = width / HEADER_ASPECT
  return {
    width,
    x: clamp(Math.round(r.x), 0, Math.floor(w - width)),
    y: clamp(Math.round(r.y), 0, Math.floor(h - height)),
  }
}

/** The region the old top, middle, or bottom choice kept: the full 3:1 width, centered across, at the chosen edge. */
export function focusHeaderRect(focus: HeaderFocus, w: number, h: number): HeaderRect {
  const width = Math.floor(fullHeaderWidth(w, h))
  const spare = h - width / HEADER_ASPECT
  const y = focus === 'top' ? 0 : focus === 'bottom' ? spare : spare / 2
  return clampHeaderRect({ width, x: (w - width) / 2, y }, w, h)
}

/** The default region: full 3:1 width, centered. The same one the old "middle" choice kept. */
export const centerHeaderRect = (w: number, h: number) => focusHeaderRect('center', w, h)

export const headerZoomOf = (r: HeaderRect, w: number, h: number) => fullHeaderWidth(w, h) / r.width

/** Resizes the region to a zoom (clamped to [1, maxHeaderZoom]) around its current center. */
export function zoomHeaderRect(r: HeaderRect, zoom: number, w: number, h: number): HeaderRect {
  const z = clamp(zoom, 1, maxHeaderZoom(w, h))
  const width = fullHeaderWidth(w, h) / z
  const cx = r.x + r.width / 2
  const cy = r.y + rectHeight(r) / 2
  return clampHeaderRect({ width, x: cx - width / 2, y: cy - width / HEADER_ASPECT / 2 }, w, h)
}

/** Moves the region by (dx, dy) source pixels, staying inside the image. */
export const moveHeaderRect = (r: HeaderRect, dx: number, dy: number, w: number, h: number) =>
  clampHeaderRect({ ...r, x: r.x + dx, y: r.y + dy }, w, h)

/** A pointer drag in preview pixels as a source-pixel move. Dragging right pulls the picture right, so the region moves left. */
export function headerDragDelta(dxPreview: number, dyPreview: number, previewWidth: number, r: HeaderRect): { dx: number; dy: number } {
  const scale = r.width / (previewWidth || 1)
  return { dx: -dxPreview * scale, dy: -dyPreview * scale }
}

/** Keyboard step: 5 percent of the region width, at least one pixel. Shift moves four times as far. */
export const headerStep = (r: HeaderRect) => Math.max(1, Math.round(r.width * 0.05))
export const ZOOM_KEY_FACTOR = 1.1

/**
 * What a key does in the cropper, or null when the key is not one of its keys (so the browser keeps
 * it, for example Tab). Arrow keys move the region, plus and minus zoom, Home resets.
 */
export function headerKeyResult(key: string, shift: boolean, r: HeaderRect, w: number, h: number): HeaderRect | null {
  const s = headerStep(r) * (shift ? 4 : 1)
  switch (key) {
    case 'ArrowLeft':
      return moveHeaderRect(r, -s, 0, w, h)
    case 'ArrowRight':
      return moveHeaderRect(r, s, 0, w, h)
    case 'ArrowUp':
      return moveHeaderRect(r, 0, -s, w, h)
    case 'ArrowDown':
      return moveHeaderRect(r, 0, s, w, h)
    case '+':
    case '=':
      return zoomHeaderRect(r, headerZoomOf(r, w, h) * ZOOM_KEY_FACTOR, w, h)
    case '-':
    case '_':
      return zoomHeaderRect(r, headerZoomOf(r, w, h) / ZOOM_KEY_FACTOR, w, h)
    case 'Home':
      return centerHeaderRect(w, h)
    default:
      return null
  }
}

export const sameHeaderRect = (a: HeaderRect, b: HeaderRect) => a.x === b.x && a.y === b.y && a.width === b.width

/** Form values for a region, in 1/10000 of the image. */
export function headerCropFromRect(r: HeaderRect, w: number, h: number): HeaderCrop {
  return {
    x: clamp(Math.round((r.x / w) * CROP_SCALE), 0, CROP_SCALE),
    y: clamp(Math.round((r.y / h) * CROP_SCALE), 0, CROP_SCALE),
    width: clamp(Math.round((r.width / w) * CROP_SCALE), 1, CROP_SCALE),
  }
}

/** Reads the three form fields. Null (so the old focus or the center applies) unless all three are integers in range. */
export function parseHeaderCrop(x: unknown, y: unknown, width: unknown): HeaderCrop | null {
  const num = (v: unknown, min: number): number | null => {
    if (typeof v !== 'string' || !/^\d{1,5}$/.test(v)) return null
    const n = Number(v)
    return n >= min && n <= CROP_SCALE ? n : null
  }
  const px = num(x, 0)
  const py = num(y, 0)
  const pw = num(width, 1)
  return px === null || py === null || pw === null ? null : { x: px, y: py, width: pw }
}

/** The region in source pixels for form values, kept 3:1, inside the image, and at least the minimum width whatever they say. */
export function headerRectFromCrop(c: HeaderCrop, w: number, h: number): HeaderRect {
  return clampHeaderRect({ x: (c.x / CROP_SCALE) * w, y: (c.y / CROP_SCALE) * h, width: (c.width / CROP_SCALE) * w }, w, h)
}

/**
 * The crop for an upload form: the cropper's three fields (cropX, cropY, cropWidth) when all are valid,
 * else the old `focus` field (top, center, or bottom) from the first header editor, else the center.
 */
export function headerCropChoice(form: { get(name: string): unknown }): HeaderCrop | HeaderFocus {
  const crop = parseHeaderCrop(form.get('cropX'), form.get('cropY'), form.get('cropWidth'))
  if (crop) return crop
  const focus = form.get('focus')
  return isHeaderFocus(focus) ? focus : 'center'
}
