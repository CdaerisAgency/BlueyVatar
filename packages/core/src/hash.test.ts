import { describe, expect, it } from 'vitest'
import { saltSecret } from './hash.js'

describe('saltSecret', () => {
  it('prefers REPORT_IP_SECRET, then SESSION_SECRET', () => {
    expect(saltSecret({ REPORT_IP_SECRET: 'report', SESSION_SECRET: 'session' })).toBe('report')
    expect(saltSecret({ SESSION_SECRET: 'session' })).toBe('session')
  })

  it('throws in production when neither secret is set, instead of using a published constant', () => {
    expect(() => saltSecret({ NODE_ENV: 'production' })).toThrow(/REPORT_IP_SECRET/)
  })

  it('outside production, falls back to a fixed value without throwing', () => {
    expect(saltSecret({ NODE_ENV: 'development' })).not.toBe('')
  })
})
