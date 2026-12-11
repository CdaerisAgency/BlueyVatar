import { describe, expect, it } from 'vitest'
import { maskEmail, looksLikeEmail } from './mask'

describe('mask', () => {
  it('masks local part and domain name', () => {
    expect(maskEmail('Jane.Doe@example.co.uk')).toBe('J***@e***.co.uk')
    expect(maskEmail('x@y')).toBe('x***@y***')
  })
  it('checks shape', () => {
    expect(looksLikeEmail('a@b.co')).toBe(true)
    expect(looksLikeEmail('a b@c.co')).toBe(false)
    expect(looksLikeEmail('nope')).toBe(false)
  })
})
