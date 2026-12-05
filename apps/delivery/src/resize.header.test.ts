import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
// Runs the built worker, like resize.sandbox.test.ts. The package test script builds dist first.
import { sandboxedResizer } from '../dist/resize.js'

describe('header resize (issue #289)', () => {
  const resize = sandboxedResizer({ timeoutMs: 20_000 })
  const header = async () =>
    new Uint8Array(await sharp({ create: { width: 1500, height: 500, channels: 3, background: { r: 20, g: 90, b: 160 } } }).png().toBuffer())

  it.each([[1500, 500], [1000, 333], [500, 167]] as const)('returns a %i by %i image with the 3:1 shape', async (size, height) => {
    const out = await resize({ input: await header(), size, height, format: 'webp', quality: 85 })
    const meta = await sharp(Buffer.from(out)).metadata()
    expect([meta.width, meta.height]).toEqual([size, height])
    expect(Math.abs((meta.width ?? 0) / (meta.height ?? 1) - 3)).toBeLessThan(0.02)
  }, 30_000)

  it('keeps square output for a job without a height, even with a crop', async () => {
    const out = await resize({ input: await header(), size: 100, format: 'png', quality: 85, crop: { x: 0, y: 0, size: 5000 } })
    const meta = await sharp(Buffer.from(out)).metadata()
    expect([meta.width, meta.height]).toEqual([100, 100])
  }, 30_000)
})
