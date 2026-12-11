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

  it('refuses a Bluesky DID that is not the strict did:plc or did:web form', () => {
    expect(normalizeClaim('bluesky', 'did:plc:x').ok).toBe(false)
    expect(normalizeClaim('bluesky', 'did:plc:' + 'a'.repeat(24)).ok).toBe(true)
    expect(normalizeClaim('bluesky', 'did:web:example.com').ok).toBe(true)
  })
})
