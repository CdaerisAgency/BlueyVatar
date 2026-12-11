import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addClaim, verifyClaim } from '../app/account/claims/actions'
import { makeDefault } from '../app/account/avatars/actions'
import { pushImage } from '../app/integrations/actions'
import { PLATFORM_LABELS, normalizeClaim } from '@blueyvatar/core/verification'

// next/navigation's redirect() throws a RedirectError; the real unstable_rethrow must let it pass through.
const h = vi.hoisted(() => {
  class Nav extends Error {
    url: string
    digest: string
    constructor(url: string) {
      super('NEXT_REDIRECT')
      this.url = url
      this.digest = `NEXT_REDIRECT;replace;${url};307;`
    }
  }
  class RepoError extends Error {}
  return {
    Nav,
    RepoError,
    currentDid: vi.fn(),
    limited: vi.fn(async () => null),
    listClaims: vi.fn(),
    getClaim: vi.fn(),
    repoHandle: vi.fn(),
    verifyRelMe: vi.fn(),
    attestVerified: vi.fn(),
    coolingDown: vi.fn(() => false),
    methodFor: vi.fn(() => 'rel-me'),
    platformAvailable: vi.fn(() => true),
    countClaims: vi.fn(async () => 0),
    repoSession: vi.fn(async () => ({})),
    listImages: vi.fn(async () => []),
    pushApp: vi.fn(),
    pushToApp: vi.fn(),
    reportError: vi.fn(),
  }
})

vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  redirect: (url: string): never => {
    throw new h.Nav(url)
  },
}))
vi.mock('./auth', () => ({
  currentDid: h.currentDid,
  signedInDid: async () => {
    const did = await h.currentDid()
    if (!did) throw new h.Nav('/login')
    return did
  },
  oauthClient: vi.fn(),
  rememberNext: vi.fn(),
}))
vi.mock('./rate-guard', () => ({ limited: h.limited }))
vi.mock('./obs', () => ({ reportError: h.reportError, log: { warn: vi.fn(), info: vi.fn() } }))
vi.mock('./oauth', () => ({ PUBLIC_URL: 'https://bv.test', consentScope: vi.fn(), pushAppsEnabled: vi.fn(() => true) }))
vi.mock('./claim-store', () => ({ getClaimStore: () => ({ countClaims: h.countClaims, upsertClaim: vi.fn(), putState: vi.fn(), mastodonApp: vi.fn(), putMastodonApp: vi.fn() }) }))
vi.mock('./claim-providers', () => ({ methodFor: h.methodFor, platformAvailable: h.platformAvailable }))
vi.mock('./claims-repo', () => ({ createClaim: vi.fn(), getClaim: h.getClaim, listClaims: h.listClaims, putClaim: vi.fn(), repoHandle: h.repoHandle }))
vi.mock('./github-oauth', () => ({ githubAuthorizeUrl: vi.fn(), githubConfig: vi.fn() }))
vi.mock('@blueyvatar/core/verification', async (orig) => ({ ...(await orig<typeof import('@blueyvatar/core/verification')>()), authorizeUrl: vi.fn(), registerApp: vi.fn(), safeFetch: vi.fn(), verifyRelMe: h.verifyRelMe }))
vi.mock('./verification-service', () => ({ attestVerified: h.attestVerified, coolingDown: h.coolingDown, removeClaim: vi.fn() }))
vi.mock('./repo', () => ({ RepoError: h.RepoError, repoSession: h.repoSession, listImages: h.listImages, deleteImage: vi.fn(), saveNewImage: vi.fn(), setDefaultImage: vi.fn() }))
vi.mock('./server-resize', () => ({ prepareUpload: vi.fn() }))
vi.mock('./upload-screen', () => ({ screenUpload: vi.fn() }))
vi.mock('./upload-caps', () => ({ checkUploadForm: vi.fn() }))
vi.mock('./records', () => ({ validateNewImage: vi.fn() }))
vi.mock('./schedule/flow', () => ({ stripImage: vi.fn() }))
vi.mock('./schedule/store', () => ({ getScheduleStore: vi.fn() }))
vi.mock('./push-server', () => ({ pushAfterDefaultChange: vi.fn(async () => null), syncDeps: vi.fn(() => ({})) }))
vi.mock('./push-apps', async (orig) => ({ ...(await orig<typeof import('./push-apps')>()), pushApp: h.pushApp }))
vi.mock('./push-sync', () => ({ disableApp: vi.fn(), enableApp: vi.fn(), pushToApp: h.pushToApp, restorePrevious: vi.fn(), hasPushPermission: vi.fn() }))
vi.mock('./push-store', () => ({ getPushStore: vi.fn() }))

/** The URL an action redirects to. Throws if the action returns without redirecting. */
async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (err) {
    if (err instanceof h.Nav) return err.url
    throw err
  }
  throw new Error('expected a redirect')
}

function form(fields: Record<string, string>): FormData {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

function canonicalUri(platform: 'github', account: string): string {
  const r = normalizeClaim(platform, account)
  if (!r.ok) throw new Error(r.error)
  return r.value.uri
}

describe('server actions keep their redirects out of the catch block', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.currentDid.mockResolvedValue('did:plc:alice')
    h.limited.mockResolvedValue(null)
    h.platformAvailable.mockReturnValue(true)
    h.coolingDown.mockReturnValue(false)
    h.methodFor.mockReturnValue('rel-me')
  })

  it('addClaim reports "already added" instead of a generic failure', async () => {
    const uri = canonicalUri('github', 'octo')
    h.listClaims.mockResolvedValue([{ uri: 'at://x/y/z', cid: 'c', rkey: 'z', value: { uri } }])
    const url = await redirectOf(addClaim(form({ platform: 'github', account: 'octo' })))
    expect(url).toBe('/account/claims?error=You%20already%20added%20that%20account.')
    expect(h.reportError).not.toHaveBeenCalled()
  })

  it('verifyClaim shows the success message after a rel-me check passes', async () => {
    const uri = canonicalUri('github', 'octo')
    h.getClaim.mockResolvedValue({ uri: 'at://x/y/z', cid: 'c', rkey: 'z', value: { platform: 'github', uri } })
    h.repoHandle.mockResolvedValue('octo.test')
    h.verifyRelMe.mockResolvedValue({ ok: true })
    const url = await redirectOf(verifyClaim(form({ rkey: 'z' })))
    expect(url).toBe(`/account/claims?done=${encodeURIComponent(`${PLATFORM_LABELS.github} verified.`)}`)
    expect(h.attestVerified).toHaveBeenCalledOnce()
    expect(h.reportError).not.toHaveBeenCalled()
  })

  it('makeDefault reports a missing image instead of a generic failure', async () => {
    const url = await redirectOf(makeDefault(form({ rkey: 'gone' })))
    expect(url).toBe('/account/avatars?error=That%20image%20no%20longer%20exists.')
    expect(h.reportError).not.toHaveBeenCalled()
  })

  it('pushImage reports a missing image instead of a generic failure', async () => {
    h.pushApp.mockReturnValue({ id: 'bsky', name: 'Bsky', collection: 'app.test.profile' })
    const url = await redirectOf(pushImage(form({ app: 'bsky', rkey: 'gone' })))
    expect(url).toBe('/integrations?error=That%20image%20no%20longer%20exists.')
    expect(h.reportError).not.toHaveBeenCalled()
  })
})
