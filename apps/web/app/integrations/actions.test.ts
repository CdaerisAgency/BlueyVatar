import type * as Repo from '../../lib/repo'
import type { ImageRecord } from '../../lib/repo'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IMAGE_COLLECTION } from '../../lib/records'
import { testDbUrl } from '../../lib/testing/pg-schema'
import { useAppDb } from '../../lib/testing/app-db'
import { BLUESKY_PROFILE, fakePds, type FakePds } from '../../lib/testing/fake-pds'
import { Redirect } from '../../lib/testing/next-redirect'
import { testJpeg } from '../../lib/testing/push-test-server'
import { pushImage } from './actions'

const h = vi.hoisted(() => ({ did: null as string | null, pds: null as FakePds | null }))

vi.mock('next/navigation', () => import('../../lib/testing/next-redirect'))
vi.mock('../../lib/auth', () => ({
  signedInDid: async () => {
    if (!h.did) throw new Redirect('/login')
    return h.did
  },
}))
vi.mock('../../lib/repo', async (orig) => ({
  ...(await orig<typeof Repo>()),
  repoSession: async () => h.pds!.session,
}))
vi.mock('../../lib/rate-guard', () => ({ limited: async () => null }))

let accounts = 0

const image = (blob: string): ImageRecord => ({
  image: { $type: 'blob', ref: { $link: blob }, mimeType: 'image/jpeg', size: 1024 },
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

describe.skipIf(!testDbUrl)('pushImage', () => {
  useAppDb('integration_actions')
  beforeEach(() => {
    accounts++
    h.did = `did:plc:pushtest${accounts}`.padEnd(32, 'x')
    h.pds = fakePds(h.did)
  })

  it('sends the chosen image to the Bluesky profile and keeps the rest of the profile', async () => {
    h.pds!.blobs.set('bafyimg', { bytes: await testJpeg(400, 400), mime: 'image/jpeg' })
    h.pds!.seed(IMAGE_COLLECTION, 'img1', image('bafyimg'))
    h.pds!.seed(BLUESKY_PROFILE, 'self', { $type: BLUESKY_PROFILE, displayName: 'Alice' })

    const url = await redirectOf(pushImage(form({ app: 'bluesky', rkey: 'img1', from: 'avatars' })))

    expect(decodeURIComponent(url)).toContain('profile picture was updated')
    expect(h.pds!.records(BLUESKY_PROFILE).get('self')).toMatchObject({ displayName: 'Alice', avatar: { $type: 'blob', mimeType: expect.stringMatching(/^image\/(png|jpeg)$/) } })
    expect(h.pds!.blobs.size).toBe(2)
  })

  it('reports an image that is not in the repo and sends nothing', async () => {
    h.pds!.seed(BLUESKY_PROFILE, 'self', { $type: BLUESKY_PROFILE, displayName: 'Alice' })

    const url = await redirectOf(pushImage(form({ app: 'bluesky', rkey: 'gone', from: 'avatars' })))

    expect(decodeURIComponent(url)).toContain('That image no longer exists.')
    expect(h.pds!.records(BLUESKY_PROFILE).get('self')).toEqual({ $type: BLUESKY_PROFILE, displayName: 'Alice' })
    expect(h.pds!.blobs.size).toBe(0)
  })

  it('reports when the source image cannot be read and leaves the profile alone', async () => {
    h.pds!.seed(IMAGE_COLLECTION, 'img1', image('bafymissing'))
    h.pds!.seed(BLUESKY_PROFILE, 'self', { $type: BLUESKY_PROFILE, displayName: 'Alice' })

    const url = await redirectOf(pushImage(form({ app: 'bluesky', rkey: 'img1', from: 'avatars' })))

    expect(decodeURIComponent(url)).toContain('could not be read')
    expect(h.pds!.records(BLUESKY_PROFILE).get('self')).toEqual({ $type: BLUESKY_PROFILE, displayName: 'Alice' })
  })
})
