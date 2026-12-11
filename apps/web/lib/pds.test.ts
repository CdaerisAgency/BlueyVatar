import { describe, expect, it } from 'vitest'
import { isTrustedPds, linkMethod, parseTrustedHosts, pdsHost } from './pds'

describe('pds trust', () => {
  it('parses the env list', () => {
    expect(parseTrustedHosts(' Bsky.Social, ,pds.example.com')).toEqual(['bsky.social', 'pds.example.com'])
    expect(parseTrustedHosts(undefined)).toEqual([])
  })
  it('extracts hosts', () => {
    expect(pdsHost('https://PDS.example.com:8443/x')).toBe('pds.example.com')
    expect(pdsHost('nope')).toBeNull()
  })
  it('trusts only listed hosts', () => {
    expect(isTrustedPds('a.com', ['a.com'])).toBe(true)
    expect(isTrustedPds('b.com', ['a.com'])).toBe(false)
    expect(isTrustedPds(null, ['a.com'])).toBe(false)
  })
  it('uses the code method unless confirmed on a trusted host', () => {
    const trusted = ['a.com']
    expect(linkMethod({ emailConfirmed: true, host: 'a.com', trusted })).toBe('trusted_pds')
    expect(linkMethod({ emailConfirmed: false, host: 'a.com', trusted })).toBe('code')
    expect(linkMethod({ emailConfirmed: true, host: 'b.com', trusted })).toBe('code')
    expect(linkMethod({ emailConfirmed: true, host: 'a.com', trusted: [] })).toBe('code')
  })
})
