import { describe, expect, it } from 'vitest'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { isUnknownHandle } from './oauth-errors'
import { memoryOauthStores } from './oauth-stores'

const DID = 'did:plc:ewvi7nxzyoun6zhxrhs64oiz'

/** The real client, so the test sees the errors the library throws. Handle and DID lookups are stubbed; nothing leaves the process. */
function client(resolveHandle: () => Promise<string | null>, fetchDid: () => Promise<Response>): NodeOAuthClient {
  const mem = memoryOauthStores()
  return new NodeOAuthClient({
    clientMetadata: {
      client_id: 'http://localhost',
      redirect_uris: ['http://127.0.0.1/oauth/callback'],
      scope: 'atproto',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      application_type: 'web',
      dpop_bound_access_tokens: true,
    },
    stateStore: mem.oauthState,
    sessionStore: mem.oauthSession,
    handleResolver: { resolve: resolveHandle as never },
    fetch: fetchDid as never,
  })
}

const didDoc = (handle: string) =>
  new Response(
    JSON.stringify({
      '@context': ['https://www.w3.org/ns/did/v1'],
      id: DID,
      alsoKnownAs: [`at://${handle}`],
      service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }],
    }),
    { headers: { 'content-type': 'application/json' } },
  )

const authorizeError = (c: NodeOAuthClient, handle: string) => c.authorize(handle).then(() => null, (err: unknown) => err)

describe('isUnknownHandle', () => {
  it('is true when the handle resolves to no DID', async () => {
    const err = await authorizeError(client(async () => null, async () => { throw new Error('not called') }), 'nobody.example.com')
    expect(isUnknownHandle(err)).toBe(true)
  })

  it('is true when the DID document does not list the handle back', async () => {
    const err = await authorizeError(client(async () => DID, async () => didDoc('someone-else.example.com')), 'alice.example.com')
    expect(isUnknownHandle(err)).toBe(true)
  })

  it('is true for an error thrown by another bundled copy of the library', () => {
    // What the client cached by a different server chunk throws: same shape, different class objects.
    class OtherIdentityResolverError extends Error {
      override name = 'IdentityResolverError'
    }
    class OtherOAuthResolverError extends Error {}
    const err = new OtherOAuthResolverError('Failed to resolve identity: nobody.example.com', {
      cause: new OtherIdentityResolverError('Handle "nobody.example.com" does not resolve to a DID'),
    })
    expect(isUnknownHandle(err)).toBe(true)
  })

  it('is false when the DID lookup fails, so the general message stays', async () => {
    const err = await authorizeError(client(async () => DID, async () => { throw new TypeError('fetch failed') }), 'alice.example.com')
    expect(err).toBeInstanceOf(Error)
    expect(isUnknownHandle(err)).toBe(false)
  })

  it('is false when the handle is valid but its server cannot be reached', async () => {
    let calls = 0
    const err = await authorizeError(
      client(async () => DID, async () => (calls++ === 0 ? didDoc('alice.example.com') : Promise.reject(new TypeError('fetch failed')))),
      'alice.example.com',
    )
    expect(err).toBeInstanceOf(Error)
    expect(isUnknownHandle(err)).toBe(false)
  })
})
