import type { OAuthSession } from '@atproto/oauth-client-node'
import { describe, expect, it } from 'vitest'
import { getClaim } from './claims-repo'
import { RepoError } from './repo'

const sessionReplying = (status: number, body: unknown) =>
  ({
    did: 'did:plc:claimtest',
    fetchHandler: async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  }) as unknown as OAuthSession

describe('getClaim', () => {
  it('returns null when the record does not exist', async () => {
    expect(await getClaim(sessionReplying(400, { error: 'RecordNotFound' }), 'abc')).toBeNull()
  })

  it('rethrows other failures instead of reporting the account as missing', async () => {
    await expect(getClaim(sessionReplying(500, { error: 'InternalServerError' }), 'abc')).rejects.toBeInstanceOf(RepoError)
  })
})
