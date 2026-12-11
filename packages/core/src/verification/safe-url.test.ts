import { describe, expect, it } from 'vitest'
import { isPrivateIp, isPublicHostname, parseSafeHttpsUrl } from './safe-url.js'

// Same vectors as packages/avatar/src/srv.test.ts (isPublicAddress). avatar cannot import core, so keep both lists in step.
describe('isPrivateIp', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '192.0.2.1',
    '192.88.99.1',
    '100.64.0.1',
    '198.18.0.1',
    '198.51.100.7',
    '203.0.113.9',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    'fec0::1',
    '4000::1',
    '64:ff9b::808:808',
    '2002:808:808::1',
    '::808:808',
    'not-an-ip',
  ])('treats %s as private', (ip) => {
    expect(isPrivateIp(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2a00:1450:4001::1', '::ffff:8.8.8.8'])('treats %s as public', (ip) => {
    expect(isPrivateIp(ip)).toBe(false)
  })
})

describe('isPublicHostname', () => {
  it.each(['example.com', 'EXAMPLE.org.', 'a.b.co.uk', 'xn--bcher-kva.example'])('accepts %s', (host) => {
    expect(isPublicHostname(host)).toBe(true)
  })

  it.each([
    ['localhost', 'loopback name'],
    ['127.0.0.1', 'IPv4 literal'],
    ['[::1]', 'IPv6 literal'],
    ['printer.local', 'mDNS name'],
    ['nas.lan', 'home network name'],
    ['db.internal', 'internal name'],
    ['host', 'single label'],
    ['example.123', 'numeric top-level label'],
    ['bad_name.example.com', 'underscore in a label'],
  ])('refuses %s (%s)', (host) => {
    expect(isPublicHostname(host)).toBe(false)
  })
})

describe('parseSafeHttpsUrl', () => {
  it.each(['https://example.com/a?b=c', 'https://example.com:443/', 'https://EXAMPLE.com'])('accepts %s', (raw) => {
    expect(parseSafeHttpsUrl(raw)).not.toBeNull()
  })

  it.each([
    'http://example.com',
    'ftp://example.com',
    'https://user:pw@example.com',
    'https://user@example.com',
    'https://example.com:8443/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://intranet.corp/',
    'not a url',
  ])('refuses %s', (raw) => {
    expect(parseSafeHttpsUrl(raw)).toBeNull()
  })
})
