import { describe, expect, it } from 'vitest'
import { summarizeKeys } from './detail'

describe('API key summary', () => {
  it('counts each kind and state, and sums rows for the same state', () => {
    const s = summarizeKeys([
      { kind: 'secret', state: 'active', n: 2 },
      { kind: 'secret', state: 'revoked', n: 1 },
      { kind: 'publishable', state: 'expired', n: 3 },
    ])
    expect(s).toEqual({
      secret: { active: 2, expired: 0, revoked: 1 },
      publishable: { active: 0, expired: 3, revoked: 0 },
    })
  })
  it('reports zeros when the account has no keys', () => {
    expect(summarizeKeys([])).toEqual({
      secret: { active: 0, expired: 0, revoked: 0 },
      publishable: { active: 0, expired: 0, revoked: 0 },
    })
  })
})
