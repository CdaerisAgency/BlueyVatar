import { createHash, randomUUID } from 'node:crypto'
import type { NodeSavedSession, NodeSavedState } from '@atproto/oauth-client-node'
import { emailHash } from '@blueyvatar/core'
import { describe, expect, it } from 'vitest'
import { pgLinks } from './email-links-pg'
import { DEFAULT_PUSH_STATE, memoryPushStore, pgPushStore, type PushStore } from './push-store'
import { memoryOauthStores, pgOauthStores, prefixedSessionStore, type OauthStores } from './oauth-stores'
import { memoryStore, type Store } from './store'
import { testDbUrl, useSchema } from './testing/pg-schema'
const md5 = (s: string) => createHash('md5').update(s).digest('hex')

/*
 * One contract per store interface, run against the in-memory implementation and the Postgres one. Each test uses
 * its own DID, app, or key, because the Postgres schema is shared by the whole describe block.
 */

const uid = () => randomUUID().replace(/-/g, '')
const did = () => `did:plc:${uid()}`
const blob = (cid: string) => ({ $type: 'blob' as const, ref: { $link: cid }, mimeType: 'image/png', size: 10 })

function describePushStoreContract(name: string, makeStore: () => PushStore) {
  describe(`push store contract (${name})`, () => {
    it('reports the defaults for an account that never set anything', async () => {
      const s = makeStore()
      const d = did()
      expect(await s.get(d, 'bluesky')).toEqual(DEFAULT_PUSH_STATE)
      expect(await s.enabledApps(d)).toEqual([])
      expect(await s.log(d)).toEqual([])
    })

    it('keeps each app separate for the same account', async () => {
      const s = makeStore()
      const d = did()
      await s.setEnabled(d, 'bluesky', true, true)
      expect(await s.enabledApps(d)).toEqual(['bluesky'])
      expect((await s.get(d, 'tangled')).enabled).toBe(false)
      expect((await s.get(d, 'bluesky')).mayCreate).toBe(true)
    })

    it('lists only the apps that are on, and drops the create permission when the app is turned off', async () => {
      const s = makeStore()
      const d = did()
      await s.setEnabled(d, 'bluesky', true, true)
      await s.setEnabled(d, 'tangled', true, false)
      expect((await s.enabledApps(d)).sort()).toEqual(['bluesky', 'tangled'])
      await s.setEnabled(d, 'bluesky', false)
      expect(await s.enabledApps(d)).toEqual(['tangled'])
      expect(await s.get(d, 'bluesky')).toMatchObject({ enabled: false, mayCreate: false })
    })

    it('starts and clears the consent step, and turning the app on ends it', async () => {
      const s = makeStore()
      const d = did()
      await s.startConsent(d, 'bluesky')
      expect((await s.get(d, 'bluesky')).consentStartedAt).toBeInstanceOf(Date)
      await s.clearConsent(d, 'bluesky')
      expect((await s.get(d, 'bluesky')).consentStartedAt).toBeNull()
      await s.startConsent(d, 'bluesky')
      await s.setEnabled(d, 'bluesky', true)
      expect((await s.get(d, 'bluesky')).consentStartedAt).toBeNull()
    })

    it('keeps the previous avatar after a change, and forgets it after a restore', async () => {
      const s = makeStore()
      const d = did()
      const before = blob('old-cid')
      await s.recordChange(d, 'bluesky', { action: 'set', previous: before, sentCid: 'sent-1', sourceCid: 'src-1' })
      const st = await s.get(d, 'bluesky')
      expect(st).toMatchObject({ previous: before, lastSentCid: 'sent-1', lastSourceCid: 'src-1' })

      await s.recordChange(d, 'bluesky', { action: 'restore', previous: null, sentCid: 'old-cid', sourceCid: null })
      expect(await s.get(d, 'bluesky')).toMatchObject({ previous: undefined, lastSentCid: 'old-cid', lastSourceCid: null })
    })

    it('stores a null previous avatar as null, not as nothing to restore', async () => {
      const s = makeStore()
      const d = did()
      await s.recordChange(d, 'bluesky', { action: 'set', previous: null, sentCid: 'sent-1', sourceCid: 'src-1' })
      expect((await s.get(d, 'bluesky')).previous).toBeNull()
    })

    it('raises the first-automatic-change notice once, until it is dismissed', async () => {
      const s = makeStore()
      const d = did()
      await s.recordChange(d, 'bluesky', { action: 'set', previous: null, sentCid: 'manual', sourceCid: 'src-0' })
      expect((await s.get(d, 'bluesky')).autoNoticePending).toBe(false)

      await s.recordChange(d, 'bluesky', { action: 'auto_set', previous: null, sentCid: 'auto-1', sourceCid: 'src-1' })
      expect((await s.get(d, 'bluesky')).autoNoticePending).toBe(true)
      await s.dismissNotice(d, 'bluesky')
      expect((await s.get(d, 'bluesky')).autoNoticePending).toBe(false)

      await s.recordChange(d, 'bluesky', { action: 'auto_set', previous: null, sentCid: 'auto-2', sourceCid: 'src-2' })
      expect((await s.get(d, 'bluesky')).autoNoticePending).toBe(false)
    })

    it('writes one audit row per change, filtered by app and by account', async () => {
      const s = makeStore()
      const d = did()
      const other = did()
      await s.recordChange(d, 'bluesky', { action: 'set', previous: null, sentCid: 'sent-1', sourceCid: 'src-1' })
      await s.recordChange(d, 'tangled', { action: 'auto_set', previous: blob('a'), sentCid: 'sent-2', sourceCid: 'src-2' })
      const all = (await s.log(d)).map(({ app, action, fromCid, toCid, sourceCid }) => ({ app, action, fromCid, toCid, sourceCid }))
      expect(all).toEqual([
        { app: 'bluesky', action: 'set', fromCid: null, toCid: 'sent-1', sourceCid: 'src-1' },
        { app: 'tangled', action: 'auto_set', fromCid: 'a', toCid: 'sent-2', sourceCid: 'src-2' },
      ])
      expect((await s.log(d, 'tangled')).map((e) => e.toCid)).toEqual(['sent-2'])
      expect(await s.log(other)).toEqual([])
    })
  })
}

function describeOauthStoresContract(name: string, makeStores: () => OauthStores) {
  describe(`oauth stores contract (${name})`, () => {
    // The store keeps these values as opaque JSON, so each fixture fills only the fields the round trip compares.
    const state = (iss: string) => ({ iss, dpopJwk: `jwk-${iss}`, verifier: 'v' }) as unknown as NodeSavedState
    const session = (sub: string, token: string): NodeSavedSession => ({ dpopJwk: `dpop-${sub}`, tokenSet: { access_token: token, sub, iss: 'https://pds.test', token_type: 'DPoP' } as NodeSavedSession['tokenSet'] }) as unknown as NodeSavedSession

    it('returns nothing for an unknown request state, and round-trips a saved one', async () => {
      const { oauthState } = makeStores()
      const key = uid()
      expect(await oauthState.get(key)).toBeUndefined()
      await oauthState.set(key, state('https://pds.test'))
      expect(await oauthState.get(key)).toEqual(state('https://pds.test'))
      await oauthState.del(key)
      expect(await oauthState.get(key)).toBeUndefined()
    })

    it('overwrites a state under the same key', async () => {
      const { oauthState } = makeStores()
      const key = uid()
      await oauthState.set(key, state('first'))
      await oauthState.set(key, state('second'))
      expect(await oauthState.get(key)).toEqual(state('second'))
    })

    it('round-trips a session by subject, overwrites it, and deletes it', async () => {
      const { oauthSession } = makeStores()
      const sub = did()
      expect(await oauthSession.get(sub)).toBeUndefined()
      await oauthSession.set(sub, session(sub, 'token-1'))
      await oauthSession.set(sub, session(sub, 'token-2'))
      expect(await oauthSession.get(sub)).toEqual(session(sub, 'token-2'))
      await oauthSession.del(sub)
      expect(await oauthSession.get(sub)).toBeUndefined()
    })

    it('keeps the email-link session of an account apart from its sign-in session', async () => {
      const stores = makeStores()
      const sub = did()
      const linked = prefixedSessionStore(stores.oauthSession, 'link:')
      await stores.oauthSession.set(sub, session(sub, 'sign-in'))
      await linked.set(sub, session(sub, 'link-flow'))
      expect(await stores.oauthSession.get(sub)).toEqual(session(sub, 'sign-in'))
      expect(await linked.get(sub)).toEqual(session(sub, 'link-flow'))
      await linked.del(sub)
      expect(await linked.get(sub)).toBeUndefined()
      expect(await stores.oauthSession.get(sub)).toEqual(session(sub, 'sign-in'))
    })
  })
}

function describeLinksContract(name: string, makeStore: () => Store) {
  describe(`email link contract (${name})`, () => {
    const hashFor = () => emailHash(`${uid()}@contract.test`)

    it('links a new address as primary, and a second one as not primary', async () => {
      const s = makeStore().links
      const d = did()
      const a = hashFor()
      const b = hashFor()
      expect(await s.link(a, d, 'code', md5(uid()), undefined, 'contract.test')).toEqual({ ok: true, moved: false })
      expect(await s.link(b, d, 'code')).toEqual({ ok: true, moved: false })
      const rows = await s.list(d)
      expect(rows.map((r) => [r.emailHash, r.primary, r.emailDomain])).toEqual([
        [a, true, 'contract.test'],
        [b, false, null],
      ])
    })

    it('moves a verified address from another account, and the old account loses it', async () => {
      const s = makeStore().links
      const owner = did()
      const mover = did()
      const h = hashFor()
      await s.link(h, owner, 'code')
      expect(await s.inspect(mover, h)).toMatchObject({ owner: 'other' })
      expect(await s.link(h, mover, 'code')).toEqual({ ok: true, moved: true })
      expect((await s.list(owner)).map((r) => r.emailHash)).toEqual([])
      expect((await s.list(mover)).map((r) => r.emailHash)).toEqual([h])
    })

    it('holds a released address for 30 days against other accounts, but not against its own account', async () => {
      const s = makeStore().links
      const former = did()
      const other = did()
      const h = hashFor()
      await s.link(h, former, 'code')
      expect(await s.remove(former, h)).toBe(true)
      expect(await s.inspect(other, h)).toMatchObject({ owner: 'none' })
      expect((await s.inspect(other, h)).heldByOtherUntil).toBeGreaterThan(Date.now())
      expect(await s.inspect(former, h)).toMatchObject({ heldByOtherUntil: undefined })
      expect(await s.link(h, former, 'code')).toEqual({ ok: true, moved: false })
    })

    it('refuses a held address from another account with the hold date', async () => {
      const s = makeStore().links
      const former = did()
      const other = did()
      const h = hashFor()
      await s.link(h, former, 'code')
      await s.remove(former, h)
      const d = await s.link(h, other, 'code')
      expect(d.ok).toBe(false)
      expect(d).toMatchObject({ reason: 'held' })
    })

    it('makes exactly the requested address primary, and only one at a time', async () => {
      const s = makeStore().links
      const d = did()
      const a = hashFor()
      const b = hashFor()
      await s.link(a, d, 'code')
      await s.link(b, d, 'code')
      expect(await s.setPrimary(d, b)).toBe(true)
      expect((await s.list(d)).map((r) => [r.emailHash, r.primary])).toEqual([
        [b, true],
        [a, false],
      ])
      expect(await s.setPrimary(did(), b)).toBe(false)
    })

    it('promotes the oldest remaining address when the primary one is removed', async () => {
      const s = makeStore().links
      const d = did()
      const a = hashFor()
      const b = hashFor()
      await s.link(a, d, 'code')
      await s.link(b, d, 'code')
      expect(await s.remove(d, a)).toBe(true)
      expect((await s.list(d)).map((r) => [r.emailHash, r.primary])).toEqual([[b, true]])
      expect(await s.remove(d, a)).toBe(false)
    })

    it('stores the primary address for notices, and drops it when the address is removed', async () => {
      const s = makeStore().links
      const d = did()
      const a = hashFor()
      await s.link(a, d, 'code', md5(uid()), 'v1:enc-a')
      expect(await s.noticeAddress(d)).toBe('v1:enc-a')
      await s.remove(d, a)
      expect(await s.noticeAddress(d)).toBeUndefined()
    })

    it('refuses an eleventh link once the account holds the cap of 10, but not a re-verification', async () => {
      const s = makeStore().links
      const d = did()
      const hashes = Array.from({ length: 10 }, () => hashFor())
      for (const h of hashes) expect((await s.link(h, d, 'code')).ok).toBe(true)
      expect(await s.link(hashFor(), d, 'code')).toEqual({ ok: false, reason: 'cap' })
      expect(await s.link(hashes[0]!, d, 'code')).toEqual({ ok: true, moved: false })
    })

    it('unlinks everything when the account is released, and holds every address', async () => {
      const s = makeStore().links
      const d = did()
      const a = hashFor()
      const b = hashFor()
      await s.link(a, d, 'code')
      await s.link(b, d, 'code')
      expect(await s.releaseAll(d)).toBe(2)
      expect(await s.list(d)).toEqual([])
      expect((await s.inspect(did(), a)).heldByOtherUntil).toBeGreaterThan(Date.now())
      expect((await s.inspect(did(), b)).heldByOtherUntil).toBeGreaterThan(Date.now())
    })
  })
}

describe('store contracts', () => {
  describePushStoreContract('memory', () => memoryPushStore())
  describeOauthStoresContract('memory', () => memoryOauthStores())
  describeLinksContract('memory', () => memoryStore())

  describe.skipIf(!testDbUrl)('postgres', () => {
    const pool = useSchema('store_contracts', { migrations: 'all' })
    describePushStoreContract('postgres', () => pgPushStore(pool))
    describeOauthStoresContract('postgres', () => pgOauthStores(pool))
    describeLinksContract('postgres', () => ({ ...memoryStore(), links: pgLinks(pool) }))
  })
})
