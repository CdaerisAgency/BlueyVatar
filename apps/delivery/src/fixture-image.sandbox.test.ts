import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
// The worker path resolves next to the compiled module, so this test runs the built output.
// The package test script builds dist before running vitest.
import { syntheticOriginal } from '../dist/fixture-resolver.js'

describe('syntheticOriginal (forked worker, built output)', () => {
  it('makes a 1024 px JPEG', async () => {
    const bytes = await syntheticOriginal()
    const meta = await sharp(Buffer.from(bytes)).metadata()
    expect(meta).toMatchObject({ format: 'jpeg', width: 1024, height: 1024 })
  }, 30_000)
})
