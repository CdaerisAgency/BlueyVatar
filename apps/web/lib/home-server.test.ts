import { describe, expect, it } from 'vitest'
import { isExpectedHomeServerError } from './home-server'

class TokenRefreshError extends Error {}
class TokenRevokedError extends Error {}
class OAuthResponseError extends Error {
  constructor(readonly error: string) {
    super('oauth')
  }
}

describe('isExpectedHomeServerError', () => {
  it.each<[string, unknown]>([
    ['fetch failed with a refused socket', new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })],
    ['fetch failed with no cause', new TypeError('fetch failed')],
    ['a request aborted by its timeout', new DOMException('aborted', 'AbortError')],
    ['a request that timed out', new DOMException('timed out', 'TimeoutError')],
    ['an expired sign-in', new TokenRefreshError('expired')],
    ['a revoked sign-in', new TokenRevokedError('revoked')],
    ['an invalid_grant from the authorization server', new OAuthResponseError('invalid_grant')],
    ['a rate limit with HTTP 429', { status: 429 }],
    ['an XRPC RateLimitExceeded', { error: 'RateLimitExceeded' }],
    ['an expired sign-in wrapped by another error', new Error('push failed', { cause: new TokenRefreshError('expired') })],
  ])('treats %s as expected', (_, err) => {
    expect(isExpectedHomeServerError(err)).toBe(true)
  })

  it.each<[string, unknown]>([
    ['a TypeError from a bug', new TypeError("Cannot read properties of undefined (reading 'did')")],
    ['a database error', new Error('connection terminated unexpectedly')],
    ['a RangeError from image code', new RangeError('Invalid array length')],
    ['an invalid_client from the authorization server', new OAuthResponseError('invalid_client')],
    ['an HTTP 500 from the server', { status: 500 }],
    ['a string, not an error', 'fetch failed'],
    ['no error at all', undefined],
  ])('treats %s as unexpected', (_, err) => {
    expect(isExpectedHomeServerError(err)).toBe(false)
  })
})
