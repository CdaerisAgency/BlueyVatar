import { describe, expect, it } from 'vitest'
import {
  centerHeaderRect,
  clampHeaderRect,
  focusHeaderRect,
  fullHeaderWidth,
  headerCropChoice,
  headerCropFromRect,
  headerDragDelta,
  headerKeyResult,
  headerRectFromCrop,
  headerZoomOf,
  maxHeaderZoom,
  moveHeaderRect,
  parseHeaderCrop,
  rectHeight,
  zoomHeaderRect,
  type HeaderRect,
} from './header-crop'

const inside = (r: HeaderRect, w: number, h: number) => r.x >= 0 && r.y >= 0 && r.x + r.width <= w && r.y + rectHeight(r) <= h

describe('header crop region', () => {
  it('zoom 1 is the largest 3:1 region, centered', () => {
    expect(centerHeaderRect(3000, 2000)).toEqual({ x: 0, y: 500, width: 3000 }) // taller than 3:1: full width, middle band
    expect(centerHeaderRect(4000, 1000)).toEqual({ x: 500, y: 0, width: 3000 }) // wider than 3:1: full height, centered across
    expect(centerHeaderRect(1500, 500)).toEqual({ x: 0, y: 0, width: 1500 })
    expect(fullHeaderWidth(1000, 1000)).toBe(1000)
  })

  it('always keeps a 3:1 region inside the image and at least 600 pixels wide', () => {
    for (const [w, h] of [[3000, 2000], [4000, 1000], [600, 200], [601, 900], [1800, 601]] as const) {
      for (const r of [{ x: -50, y: -50, width: 10 }, { x: 99999, y: 99999, width: 99999 }, { x: 10.6, y: 3.2, width: 777.7 }]) {
        const c = clampHeaderRect(r, w, h)
        expect(inside(c, w, h)).toBe(true)
        expect(c.width).toBeGreaterThanOrEqual(Math.min(600, Math.floor(fullHeaderWidth(w, h))))
        expect(c.width).toBeLessThanOrEqual(fullHeaderWidth(w, h))
        expect(Number.isInteger(c.x) && Number.isInteger(c.y) && Number.isInteger(c.width)).toBe(true)
        expect(c.width / rectHeight(c)).toBe(3)
      }
    }
  })

  it('caps zoom so the region never drops below 600 pixels wide', () => {
    expect(maxHeaderZoom(3000, 2000)).toBe(5)
    expect(maxHeaderZoom(600, 200)).toBe(1)
    const z = zoomHeaderRect(centerHeaderRect(3000, 2000), 50, 3000, 2000)
    expect(z.width).toBe(600)
    expect(headerZoomOf(z, 3000, 2000)).toBe(5)
    // Zoom stays centered on the old center.
    expect(z.x + z.width / 2).toBe(1500)
    expect(z.y + rectHeight(z) / 2).toBe(1000)
    expect(zoomHeaderRect(z, 0.2, 3000, 2000)).toEqual(centerHeaderRect(3000, 2000))
  })

  it('moves vertically and horizontally and stops at the edges', () => {
    const zoomed = zoomHeaderRect(centerHeaderRect(3000, 2000), 2, 3000, 2000) // 1500 by 500
    expect(moveHeaderRect(zoomed, 100, -100, 3000, 2000)).toEqual({ x: zoomed.x + 100, y: zoomed.y - 100, width: 1500 })
    expect(moveHeaderRect(zoomed, -1e6, -1e6, 3000, 2000)).toEqual({ x: 0, y: 0, width: 1500 })
    expect(moveHeaderRect(zoomed, 1e6, 1e6, 3000, 2000)).toEqual({ x: 1500, y: 1500, width: 1500 })
  })

  it('turns a drag in preview pixels into an opposite source move scaled to the region', () => {
    expect(headerDragDelta(60, -30, 600, { x: 0, y: 0, width: 1200 })).toEqual({ dx: -120, dy: 60 })
  })
})

describe('keyboard', () => {
  const w = 3000
  const h = 2000
  const start = centerHeaderRect(w, h) // { x: 0, y: 500, width: 3000 }, step 150

  it('arrow keys move by 5 percent of the width, Shift by four times that', () => {
    expect(headerKeyResult('ArrowDown', false, start, w, h)).toEqual({ ...start, y: 650 })
    expect(headerKeyResult('ArrowUp', true, start, w, h)).toEqual({ ...start, y: 0 }) // clamped at the top
    expect(headerKeyResult('ArrowLeft', false, start, w, h)).toEqual(start) // already full width: nowhere to go
    const zoomed = zoomHeaderRect(start, 2, w, h)
    expect(headerKeyResult('ArrowRight', false, zoomed, w, h)).toEqual({ ...zoomed, x: zoomed.x + 75 })
    expect(headerKeyResult('ArrowLeft', true, zoomed, w, h)).toEqual({ ...zoomed, x: zoomed.x - 300 })
  })

  it('plus and minus zoom, Home resets, and other keys are left to the browser', () => {
    const inBy = headerKeyResult('+', false, start, w, h)!
    expect(headerZoomOf(inBy, w, h)).toBeCloseTo(1.1, 2)
    expect(headerKeyResult('=', false, start, w, h)).toEqual(inBy)
    expect(headerKeyResult('-', false, inBy, w, h)!.width).toBe(3000) // back to zoom 1 (the center may round by a pixel)
    expect(headerKeyResult('-', false, start, w, h)).toEqual(start) // never below zoom 1
    expect(headerKeyResult('Home', false, moveHeaderRect(inBy, 99, 99, w, h), w, h)).toEqual(start)
    for (const key of ['Tab', 'Enter', ' ', 'a', 'Escape']) expect(headerKeyResult(key, false, start, w, h)).toBeNull()
  })
})

describe('form values', () => {
  it('round-trip a region through 1/10000 units', () => {
    const r = { x: 300, y: 700, width: 1200 }
    const c = headerCropFromRect(r, 3000, 2000)
    expect(c).toEqual({ x: 1000, y: 3500, width: 4000 })
    expect(headerRectFromCrop(c, 3000, 2000)).toEqual(r)
  })

  it('re-clamps whatever the client sent', () => {
    // Width under the minimum, position past the edge.
    expect(headerRectFromCrop({ x: 10000, y: 10000, width: 1 }, 3000, 2000)).toEqual({ x: 2400, y: 1800, width: 600 })
    expect(headerRectFromCrop({ x: 0, y: 0, width: 10000 }, 3000, 2000)).toEqual({ x: 0, y: 0, width: 3000 })
  })

  it('parses only three whole numbers in range', () => {
    expect(parseHeaderCrop('0', '5000', '10000')).toEqual({ x: 0, y: 5000, width: 10000 })
    expect(parseHeaderCrop('', '', '')).toBeNull()
    expect(parseHeaderCrop('1', '2', '0')).toBeNull()
    expect(parseHeaderCrop('1.5', '2', '3')).toBeNull()
    expect(parseHeaderCrop('-1', '2', '3')).toBeNull()
    expect(parseHeaderCrop('10001', '2', '3')).toBeNull()
    expect(parseHeaderCrop(null, '2', '3')).toBeNull()
  })

  it('prefers the cropper fields, then the old focus value, then the center', () => {
    const form = (v: Record<string, string>) => ({ get: (k: string) => v[k] ?? null })
    expect(headerCropChoice(form({ cropX: '1', cropY: '2', cropWidth: '3', focus: 'top' }))).toEqual({ x: 1, y: 2, width: 3 })
    expect(headerCropChoice(form({ cropX: '', cropY: '', cropWidth: '', focus: 'bottom' }))).toBe('bottom')
    expect(headerCropChoice(form({ focus: 'top' }))).toBe('top')
    expect(headerCropChoice(form({ focus: 'sideways' }))).toBe('center')
    expect(headerCropChoice(form({}))).toBe('center')
  })

  it('the old top, middle, and bottom choices map to full-width regions at those edges', () => {
    expect(focusHeaderRect('top', 3000, 2000)).toEqual({ x: 0, y: 0, width: 3000 })
    expect(focusHeaderRect('center', 3000, 2000)).toEqual({ x: 0, y: 500, width: 3000 })
    expect(focusHeaderRect('bottom', 3000, 2000)).toEqual({ x: 0, y: 1000, width: 3000 })
  })
})

describe('what the profile page reads is unchanged', () => {
  it('a cropped upload writes the same headerImage shape, so core, delivery, and /p/{handle} read it as before', async () => {
    const { buildHeaderRecord } = await import('./header')
    const { profileHeader } = await import('@blueyvatar/core/profile-header')
    const blob = { $type: 'blob', ref: { $link: 'bafkreiabcdefghijklmnop' }, mimeType: 'image/jpeg', size: 1234 } as never
    const record = buildHeaderRecord({ blob, alt: 'A beach', labels: undefined, textColor: '#ffffff' })
    // No crop field: the cut-out image is the whole header, which is what the published lexicon promises.
    expect(Object.keys(record).sort()).toEqual(['alt', 'image', 'textColor'])
    expect(profileHeader({ headerImage: record })).toEqual({ cid: 'bafkreiabcdefghijklmnop', alt: 'A beach', rating: 'g', textColor: '#ffffff' })
  })
})
