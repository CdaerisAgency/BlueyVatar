import type * as Repo from '../../../lib/repo'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLAIM_COLLECTION, MAX_CLAIMS, type ClaimRecord } from '@blueyvatar/core/verification'
import { testDbUrl } from '../../../lib/testing/pg-schema'
import { useAppDb } from '../../../lib/testing/app-db'
import { fakePds, type FakePds } from '../../../lib/testing/fake-pds'
import { Redirect } from '../../../lib/testing/next-redirect'
import { addClaim, deleteClaimAction, setHidden } from './actions'
import { getClaimStore } from '../../../lib/claim-store'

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

/** Runs an action that ends in a redirect and returns the page it sent the user to. */
async function redirectOf(run: Promise<unknown>): Promise<string> {
  const err = await run.then(
    () => null,
    (e: unknown) => e,
  )
  if (!(err instanceof Redirect)) throw new Error('expected the action to redirect')
  return err.url
}

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

const githubClaim = (login: string): ClaimRecord => ({ platform: 'github', uri: `https://github.com/${login}`, createdAt: '2024-01-01T00:00:00.000Z' })

describe.skipIf(!testDbUrl)('claim actions', () => {
  const pool = useAppDb('claim_actions')
  beforeEach(() => {
    // Each test gets its own account, so rows left by earlier tests never count against it.
    accounts++
    h.did = `did:plc:claimtest${accounts}`.padEnd(32, 'x')
    h.pds = fakePds(h.did)
  })

  describe('addClaim', () => {
    it('writes the claim to the repo and mirrors it in the claims table', async () => {
      const url = await redirectOf(addClaim(form({ platform: 'github', account: 'alice' })))
      expect(url).toMatch(/^\/account\/claims\?done=/)
      expect([...h.pds!.records(CLAIM_COLLECTION).values()]).toEqual([expect.objectContaining({ platform: 'github', uri: 'https://github.com/alice' })])
      expect(await getClaimStore().countClaims(h.did!)).toBe(1)
    })

    it('refuses an account the user already added, without a second write', async () => {
      await redirectOf(addClaim(form({ platform: 'github', account: 'alice' })))
      const url = await redirectOf(addClaim(form({ platform: 'github', account: 'https://github.com/alice' })))
      expect(decodeURIComponent(url)).toContain('You already added that account.')
      expect(h.pds!.records(CLAIM_COLLECTION).size).toBe(1)
    })

    it('counts rows the repo list does not show, so the cap holds', async () => {
      for (let i = 0; i < MAX_CLAIMS; i++) await getClaimStore().upsertClaim(h.did!, `orphan${i}`, githubClaim(`u${i}`))
      const url = await redirectOf(addClaim(form({ platform: 'github', account: 'alice' })))
      expect(decodeURIComponent(url)).toContain(`You can keep up to ${MAX_CLAIMS} accounts`)
      expect(h.pds!.records(CLAIM_COLLECTION).size).toBe(0)
    })

    it('rejects a malformed account before any repo call', async () => {
      const url = await redirectOf(addClaim(form({ platform: 'github', account: 'not a login!!' })))
      expect(url).toContain('error=')
      expect(h.pds!.records(CLAIM_COLLECTION).size).toBe(0)
    })

    it('sends a signed-out user to sign-in', async () => {
      h.did = null
      expect(await redirectOf(addClaim(form({ platform: 'github', account: 'alice' })))).toBe('/login')
    })
  })

  describe('setHidden', () => {
    it('hides and shows the claim in both the repo and the claims table', async () => {
      const rec = githubClaim('alice')
      h.pds!.seed(CLAIM_COLLECTION, 'c1', rec)
      await getClaimStore().upsertClaim(h.did!, 'c1', rec)

      expect(decodeURIComponent(await redirectOf(setHidden(form({ rkey: 'c1', hidden: 'true' }))))).toContain('Hidden from your profile.')
      expect(h.pds!.records(CLAIM_COLLECTION).get('c1')).toMatchObject({ hidden: true })
      const row = await pool.query('SELECT record FROM claims WHERE did = $1 AND rkey = $2', [h.did, 'c1'])
      expect(row.rows[0].record).toMatchObject({ hidden: true })

      expect(decodeURIComponent(await redirectOf(setHidden(form({ rkey: 'c1', hidden: 'false' }))))).toContain('Shown on your profile.')
      expect(h.pds!.records(CLAIM_COLLECTION).get('c1')).toMatchObject({ hidden: false })
    })

    it('reports a claim that is not in the repo', async () => {
      const url = await redirectOf(setHidden(form({ rkey: 'missing', hidden: 'true' })))
      expect(decodeURIComponent(url)).toContain('That account no longer exists.')
    })
  })

  describe('deleteClaimAction', () => {
    it('removes the claim from the repo and from the claims table', async () => {
      const rec = githubClaim('alice')
      h.pds!.seed(CLAIM_COLLECTION, 'c1', rec)
      await getClaimStore().upsertClaim(h.did!, 'c1', rec)
      const url = await redirectOf(deleteClaimAction(form({ rkey: 'c1' })))
      expect(url).toContain('done=')
      expect(h.pds!.records(CLAIM_COLLECTION).size).toBe(0)
      expect(await getClaimStore().countClaims(h.did!)).toBe(0)
    })
  })
})
