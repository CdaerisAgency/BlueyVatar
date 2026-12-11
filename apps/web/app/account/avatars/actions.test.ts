import type * as Repo from '../../../lib/repo'
import type { ImageRecord } from '../../../lib/repo'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IMAGE_COLLECTION, PROFILE_COLLECTION } from '../../../lib/records'
import { testDbUrl } from '../../../lib/testing/pg-schema'
import { useAppDb } from '../../../lib/testing/app-db'
import { fakePds, type FakePds } from '../../../lib/testing/fake-pds'
import { Redirect } from '../../../lib/testing/next-redirect'
import { makeDefault } from './actions'

const h = vi.hoisted(() => ({ did: null as string | null, pds: null as FakePds | null }))

vi.mock('next/navigation', () => import('../../../lib/testing/next-redirect'))
vi.mock('../../../lib/auth', () => ({
  signedInDid: async () => {
    if (!h.did) throw new Redirect('/login')
    return h.did
  },
}))
vi.mock('../../../lib/repo', async (orig) => ({
  ...(await orig<typeof Repo>()),
  repoSession: async () => h.pds!.session,
}))
vi.mock('../../../lib/rate-guard', () => ({ limited: async () => null }))

let accounts = 0

const avatar = (isDefault: boolean): ImageRecord => ({
  image: { $type: 'blob', ref: { $link: 'bafkreiavatar' }, mimeType: 'image/png', size: 1024 },
  isDefault,
  createdAt: '2024-01-01T00:00:00.000Z',
})

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

/** Runs an action that ends in a redirect and returns the page it sent the user to. */
async function redirectOf(run: Promise<unknown>): Promise<string> {
  const err = await run.then(
    () => null,
    (e: unknown) => e,
  )
  if (!(err instanceof Redirect)) throw new Error('expected the action to redirect')
  return err.url
}

describe.skipIf(!testDbUrl)('makeDefault', () => {
  useAppDb('avatar_actions')
  beforeEach(() => {
    accounts++
    h.did = `did:plc:avatartest${accounts}`.padEnd(32, 'x')
    h.pds = fakePds(h.did)
  })

  it('makes the chosen image the default in every image record and points the profile at it', async () => {
    h.pds!.seed(IMAGE_COLLECTION, 'img1', avatar(true))
    h.pds!.seed(IMAGE_COLLECTION, 'img2', avatar(false))
    h.pds!.seed(PROFILE_COLLECTION, 'self', { createdAt: '2024-01-01T00:00:00.000Z', jobTitle: 'Engineer' })

    const url = await redirectOf(makeDefault(form({ rkey: 'img2' })))

    expect(decodeURIComponent(url)).toContain('Default image updated.')
    expect(h.pds!.records(IMAGE_COLLECTION).get('img1')).toMatchObject({ isDefault: false })
    expect(h.pds!.records(IMAGE_COLLECTION).get('img2')).toMatchObject({ isDefault: true })
    expect(h.pds!.records(PROFILE_COLLECTION).get('self')).toMatchObject({
      jobTitle: 'Engineer',
      defaultImage: { uri: `at://${h.did}/${IMAGE_COLLECTION}/img2`, cid: expect.any(String) },
    })
  })

  it('reports an image that is not in the repo and changes nothing', async () => {
    h.pds!.seed(IMAGE_COLLECTION, 'img1', avatar(true))

    const url = await redirectOf(makeDefault(form({ rkey: 'gone' })))

    expect(decodeURIComponent(url)).toContain('That image no longer exists.')
    expect(h.pds!.records(IMAGE_COLLECTION).get('img1')).toMatchObject({ isDefault: true })
    expect(h.pds!.records(PROFILE_COLLECTION).size).toBe(0)
  })

  it('sends a signed-out user to sign-in', async () => {
    h.did = null
    expect(await redirectOf(makeDefault(form({ rkey: 'img1' })))).toBe('/login')
  })
})
