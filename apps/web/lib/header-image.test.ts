import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { HEADER_MAX_BYTES } from '@blueyvatar/core/profile-header'
import { BAND_COLS, BAND_ROWS, HEADER_TOO_SMALL, headerTextColor, prepareHeader, type Rgb } from './header-image'

const solid = (width: number, height: number, c: { r: number; g: number; b: number }, fmt: 'png' | 'jpeg' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: c } })[fmt]().toBuffer().then((b) => new Uint8Array(b))

const meta = (b: Uint8Array) => sharp(Buffer.from(b)).metadata()

describe('prepareHeader output', () => {
  it.each([
    [2400, 1200, 1500, 500],
    [3000, 3000, 1500, 500],
    [1000, 1000, 999, 333],
    [1500, 500, 1500, 500],
    [900, 400, 900, 300],
    [600, 200, 600, 200],
  ] as const)('turns a %i by %i upload into %i by %i (3:1, never larger than 1500 by 500)', async (w, h, ow, oh) => {
    const r = await prepareHeader(await solid(w, h, { r: 20, g: 40, b: 80 }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const m = await meta(r.value.bytes)
    expect([m.width, m.height]).toEqual([ow, oh])
    expect([r.value.width, r.value.height]).toEqual([ow, oh])
    expect(m.width! / m.height!).toBe(3)
    expect(r.value.bytes.byteLength).toBeLessThanOrEqual(HEADER_MAX_BYTES)
  }, 30_000)

  it('rejects an image below 600 by 200 and one that is not a PNG or JPEG', async () => {
    const small = await prepareHeader(await solid(500, 400, { r: 0, g: 0, b: 0 }))
    expect(small).toEqual({ ok: false, error: HEADER_TOO_SMALL })
    const text = await prepareHeader(new TextEncoder().encode('not an image'))
    expect(text.ok).toBe(false)
  })

  it('removes photo metadata and applies the orientation first', async () => {
    const tagged = new Uint8Array(await sharp({ create: { width: 1800, height: 600, channels: 3, background: { r: 9, g: 9, b: 9 } } })
      .withExif({ IFD0: { Copyright: 'secret-gps-owner' } }).jpeg().toBuffer())
    expect(Buffer.from(tagged).includes('secret-gps-owner')).toBe(true)
    const r = await prepareHeader(tagged)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Buffer.from(r.value.bytes).includes('secret-gps-owner')).toBe(false)
    expect((await meta(r.value.bytes)).exif).toBeUndefined()
    // A portrait-oriented 600 by 1800 file is 1800 by 600 once displayed, so it passes the size check.
    const sideways = new Uint8Array(await sharp({ create: { width: 600, height: 1800, channels: 3, background: { r: 9, g: 9, b: 9 } } }).jpeg().withMetadata({ orientation: 6 }).toBuffer())
    const rot = await prepareHeader(sideways)
    expect(rot.ok).toBe(true)
  }, 30_000)

  it('keeps a PNG a PNG when it fits, and falls back to JPEG under 1 MB for a noisy one', async () => {
    const png = await prepareHeader(await solid(1600, 800, { r: 200, g: 200, b: 200 }))
    expect(png.ok && png.value.mime).toBe('image/png')
    const noise = Buffer.alloc(1800 * 900 * 3)
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24
    const big = new Uint8Array(await sharp(noise, { raw: { width: 1800, height: 900, channels: 3 } }).png().toBuffer())
    const r = await prepareHeader(big)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.mime).toBe('image/jpeg')
    expect(r.value.bytes.byteLength).toBeLessThanOrEqual(HEADER_MAX_BYTES)
    expect(Math.max(r.value.width, 0)).toBeLessThanOrEqual(1500)
  }, 60_000)
})

describe('contrast check against overlaid text', () => {
  const grid = (c: Rgb) => Array.from({ length: BAND_COLS * BAND_ROWS }, () => c)
  it('picks white on a dark band and near-black on a light one', async () => {
    expect(headerTextColor(grid([10, 20, 40]))).toBe('#ffffff')
    expect(headerTextColor(grid([240, 240, 235]))).toBe('#1a1a1a')
    const dark = await prepareHeader(await solid(1500, 500, { r: 10, g: 20, b: 40 }))
    expect(dark.ok && dark.value.textColor).toBe('#ffffff')
    const light = await prepareHeader(await solid(1500, 500, { r: 245, g: 245, b: 240 }))
    expect(light.ok && light.value.textColor).toBe('#1a1a1a')
  }, 30_000)
  it('returns null for a mid-tone band where neither text color reaches 4.5 to 1', async () => {
    expect(headerTextColor(grid([119, 119, 119]))).toBeNull()
    const mid = await prepareHeader(await solid(1500, 500, { r: 119, g: 119, b: 119 }))
    expect(mid.ok && mid.value.textColor).toBeNull()
  }, 30_000)
  it('returns null when the band is half dark and half light, and tolerates a few stray areas', () => {
    const half = grid([0, 0, 0]).map((a, i) => (i % 2 ? ([255, 255, 255] as Rgb) : a))
    expect(headerTextColor(half)).toBeNull()
    const mostlyDark = grid([0, 0, 0])
    mostlyDark[0] = [255, 255, 255]
    mostlyDark[1] = [255, 255, 255]
    expect(headerTextColor(mostlyDark)).toBe('#ffffff')
    expect(headerTextColor([])).toBeNull()
  })
  it('only looks at the lower part of the image', async () => {
    // Light top 60 percent, dark bottom 40 percent: white text passes because only the bottom band counts.
    const top = await sharp({ create: { width: 1500, height: 300, channels: 3, background: { r: 250, g: 250, b: 250 } } }).png().toBuffer()
    const bottom = await sharp({ create: { width: 1500, height: 200, channels: 3, background: { r: 5, g: 5, b: 20 } } }).png().toBuffer()
    const img = new Uint8Array(await sharp({ create: { width: 1500, height: 500, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite([{ input: top, left: 0, top: 0 }, { input: bottom, left: 0, top: 300 }]).png().toBuffer())
    const r = await prepareHeader(img)
    expect(r.ok && r.value.textColor).toBe('#ffffff')
  }, 30_000)
})
