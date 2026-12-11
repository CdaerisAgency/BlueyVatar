import type { OAuthSession } from '@atproto/oauth-client-node'
import { emailHash } from '@blueyvatar/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { linkFromSession } from './link'
import { getStore } from './store'

const TRUSTED = 'pds.trusted.test'

/** The slice of an OAuth session that linkFromSession reads: the home server's email and the PDS it points at. */
function sessionFor(did: string, opts: { email?: string; emailConfirmed?: boolean; pds: string }): OAuthSession {
  const body = opts.email === undefined ? {} : { email: opts.email, emailConfirmed: opts.emailConfirmed }
  // Only fetchHandler and getTokenInfo are read, so the rest of OAuthSession is left out.
  return {
    did,
    fetchHandler: async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
    getTokenInfo: async () => ({ aud: opts.pds }),
  } as unknown as OAuthSession
}

const trustedPds = `https://${TRUSTED}/`
const elsewherePds = 'https://pds.example.test/'

describe('linkFromSession', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('links a confirmed email straight away on a trusted home server', async () => {
    vi.stubEnv('TRUSTED_PDS_HOSTS', TRUSTED)
    const did = 'did:plc:linktrustedaaaaaaaaaaaaa'
    const email = 'trusted-link@example.test'

    const outcome = await linkFromSession(sessionFor(did, { email, emailConfirmed: true, pds: trustedPds }))

    expect(outcome.kind).toBe('linked')
    expect((await getStore().links.list(did)).map((l) => l.emailHash)).toEqual([emailHash(email)])
    expect(await getStore().codes.get(did)).toBeUndefined()
  })

  it('mails a code instead when the trusted home server holds an address another account owns', async () => {
    vi.stubEnv('TRUSTED_PDS_HOSTS', TRUSTED)
    const owner = 'did:plc:linkownerbbbbbbbbbbbbbbb'
    const did = 'did:plc:linkclaimantccccccccccccc'
    const email = 'contested-link@example.test'
    await getStore().links.link(emailHash(email), owner, 'code')

    const outcome = await linkFromSession(sessionFor(did, { email, emailConfirmed: true, pds: trustedPds }))

    expect(outcome.kind).toBe('code_sent')
    expect(await getStore().codes.get(did)).toBeDefined()
    expect((await getStore().links.list(did)).map((l) => l.emailHash)).not.toContain(emailHash(email))
  })

  it('mails a code when the home server is not trusted, even with a confirmed email', async () => {
    vi.stubEnv('TRUSTED_PDS_HOSTS', TRUSTED)
    const did = 'did:plc:linkuntrusteddddddddddddd'
    const email = 'untrusted-link@example.test'

    const outcome = await linkFromSession(sessionFor(did, { email, emailConfirmed: true, pds: elsewherePds }))

    expect(outcome.kind).toBe('code_sent')
    expect(await getStore().codes.get(did)).toBeDefined()
    expect(await getStore().links.list(did)).toEqual([])
  })

  it('mails a code on a trusted home server when the email is not confirmed', async () => {
    vi.stubEnv('TRUSTED_PDS_HOSTS', TRUSTED)
    const did = 'did:plc:linkunconfirmedeeeeeeeeee'
    const email = 'unconfirmed-link@example.test'

    const outcome = await linkFromSession(sessionFor(did, { email, emailConfirmed: false, pds: trustedPds }))

    expect(outcome.kind).toBe('code_sent')
    expect(await getStore().links.list(did)).toEqual([])
  })
})
