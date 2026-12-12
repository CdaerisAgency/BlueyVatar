import { describe, expect, it } from 'vitest'
import { SESSION_TTL_MS, parseSession, signSession } from './session-cookie'

const DID = 'did:plc:abc123'
const SID = 's' + 'A'.repeat(22)

describe('session cookie', () => {
  it('round-trips a DID', () => {
    const c = signSession(DID, 's3cret', 1000, SID)
    expect(parseSession(c, 's3cret', 2000)?.did ?? null).toBe(DID)
  })
  it('rejects tampering, wrong secret, and expiry', () => {
    const c = signSession(DID, 's3cret', 1000, SID)
    expect(parseSession(c.replace('abc123', 'abc124'), 's3cret', 2000)?.did ?? null).toBeNull()
    expect(parseSession(c, 'other', 2000)?.did ?? null).toBeNull()
    expect(parseSession(c, 's3cret', 1000 + SESSION_TTL_MS)?.did ?? null).toBeNull()
    expect(parseSession(undefined, 's3cret', 0)?.did ?? null).toBeNull()
    expect(parseSession('junk', 's3cret', 0)?.did ?? null).toBeNull()
  })
})
