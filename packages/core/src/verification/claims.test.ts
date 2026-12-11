import { describe, expect, it } from 'vitest'
import { normalizeClaim } from './claims.js'

describe('normalizeClaim', () => {
  it('reads a username from a profile URL', () => {
    expect(normalizeClaim('github', 'https://github.com/alice')).toEqual({ ok: true, value: { platform: 'github', uri: 'https://github.com/alice' } })
  })

  it('rejects malformed percent-encoding in a profile URL instead of throwing', () => {
    expect(() => normalizeClaim('github', 'https://github.com/%E0%A4%A')).not.toThrow()
    expect(normalizeClaim('github', 'https://github.com/%E0%A4%A').ok).toBe(false)
  })
})
