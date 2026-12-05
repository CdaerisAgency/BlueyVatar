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

describe('cropping a chosen region (drag cropper) and the old top, middle, bottom choice', () => {
  // 1800 by 1800: red, green, blue horizontal bands, each 600 tall; the green band has a white left half.
  const banded = async (fmt: 'png' | 'jpeg' = 'png') => {
    const band = (c: { r: number; g: number; b: number }, width = 1800) => sharp({ create: { width, height: 600, channels: 3, background: c } }).png().toBuffer()
    const img = sharp({ create: { width: 1800, height: 1800, channels: 3, background: { r: 0, g: 0, b: 0 } } }).composite([
      { input: await band({ r: 255, g: 0, b: 0 }), left: 0, top: 0 },
      { input: await band({ r: 0, g: 255, b: 0 }), left: 0, top: 600 },
      { input: await band({ r: 255, g: 255, b: 255 }, 900), left: 0, top: 600 },
      { input: await band({ r: 0, g: 0, b: 255 }), left: 0, top: 1200 },
    ])
    return new Uint8Array(await img[fmt]().toBuffer())
  }
  const pixel = async (b: Uint8Array, x: number, y: number) => {
    const { data, info } = await sharp(Buffer.from(b)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const i = (y * info.width + x) * 3
    return [data[i]!, data[i + 1]!, data[i + 2]!]
  }
  const near = (got: readonly number[], want: readonly number[]) => got.every((v, i) => Math.abs(v - want[i]!) < 40)

  it.each([
    ['top', [255, 0, 0]],
    ['center', [0, 255, 0]],
    ['bottom', [0, 0, 255]],
  ] as const)('the old %s choice still keeps the same band', async (focus, color) => {
    const r = await prepareHeader(await banded(), focus)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect([r.value.width, r.value.height]).toEqual([1500, 500])
    expect(near(await pixel(r.value.bytes, 1400, 250), color)).toBe(true)
  }, 30_000)

  it('a cropper region equal to an old choice gives the same picture as that choice', async () => {
    const src = await banded()
    for (const [focus, y] of [['top', 0], ['center', 3333], ['bottom', 6667]] as const) {
      const old = await prepareHeader(src, focus)
      const cropped = await prepareHeader(src, { x: 0, y, width: 10000 })
      expect(old.ok && cropped.ok).toBe(true)
      if (!old.ok || !cropped.ok) return
      expect([cropped.value.width, cropped.value.height]).toEqual([old.value.width, old.value.height])
      for (const [px, py] of [[100, 100], [1400, 250], [750, 450]] as const) {
        expect(near(await pixel(cropped.value.bytes, px, py), await pixel(old.value.bytes, px, py))).toBe(true)
      }
    }
  }, 60_000)

  it('cuts out a zoomed region anywhere in the picture, never enlarged', async () => {
    // 600 by 200 at x 0, y 650: inside the white left half of the green band.
    const white = await prepareHeader(await banded(), { x: 0, y: 3611, width: 3333 })
    expect(white.ok).toBe(true)
    if (!white.ok) return
    expect([white.value.width, white.value.height]).toEqual([600, 200])
    expect(near(await pixel(white.value.bytes, 300, 100), [255, 255, 255])).toBe(true)
    expect(white.value.textColor).toBe('#1a1a1a')
    // The same size at the right edge of the green band is green.
    const green = await prepareHeader(await banded(), { x: 6667, y: 3611, width: 3333 })
    expect(green.ok && near(await pixel(green.value.bytes, 300, 100), [0, 255, 0])).toBe(true)
  }, 30_000)

  it('clamps a region that runs past the edges or under the minimum width', async () => {
    const r = await prepareHeader(await banded(), { x: 10000, y: 10000, width: 1 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect([r.value.width, r.value.height]).toEqual([600, 200])
    expect(near(await pixel(r.value.bytes, 300, 100), [0, 0, 255])).toBe(true) // bottom right corner: blue band
  }, 30_000)

  it('measures the region on the displayed image when the file has an EXIF orientation', async () => {
    // Displayed 1800 by 600: red, green, blue thirds left to right, and the lower half of the blue third white.
    const block = (w: number, h: number, c: { r: number; g: number; b: number }) => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer()
    const upright = await sharp({ create: { width: 1800, height: 600, channels: 3, background: { r: 0, g: 0, b: 0 } } }).composite([
      { input: await block(600, 600, { r: 255, g: 0, b: 0 }), left: 0, top: 0 },
      { input: await block(600, 600, { r: 0, g: 255, b: 0 }), left: 600, top: 0 },
      { input: await block(600, 300, { r: 0, g: 0, b: 255 }), left: 1200, top: 0 },
      { input: await block(600, 300, { r: 255, g: 255, b: 255 }), left: 1200, top: 300 },
    ]).png().toBuffer()
    // Stored 600 by 1800, turned a quarter to the left; orientation 6 turns it back for display.
    const turned = new Uint8Array(await sharp(upright).rotate(-90).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer())
    const m = await meta(turned)
    expect([m.width, m.height, m.orientation]).toEqual([600, 1800, 6])
    const rightTop = await prepareHeader(turned, { x: 6667, y: 0, width: 3333 })
    expect(rightTop.ok).toBe(true)
    if (!rightTop.ok) return
    expect([rightTop.value.width, rightTop.value.height]).toEqual([600, 200])
    expect(near(await pixel(rightTop.value.bytes, 300, 100), [0, 0, 255])).toBe(true)
    const rightBottom = await prepareHeader(turned, { x: 6667, y: 6667, width: 3333 })
    expect(rightBottom.ok && near(await pixel(rightBottom.value.bytes, 300, 100), [255, 255, 255])).toBe(true)
    const left = await prepareHeader(turned, { x: 0, y: 3333, width: 3333 })
    expect(left.ok && near(await pixel(left.value.bytes, 300, 100), [255, 0, 0])).toBe(true)
  }, 30_000)
})
