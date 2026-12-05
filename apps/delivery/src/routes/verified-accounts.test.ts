import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { MemoryLicenseStore } from '../licenses.js'
import type { VerifiedAccount } from '../store.js'
import { PUBLIC_VISIBILITY } from '../store.js'
import { DID, ident, lic, setup } from '../test/harness.js'
import { SEARCH_KEY_LIMIT, SEARCH_PAGE_SIZE } from './verified-accounts.js'

const key = { 'x-api-key': 'sk_test' }
const acct = (platform: string, uri: string, hidden = false): VerifiedAccount => ({ platform, uri, verifiedAt: '2026-01-01T00:00:00.000Z', hidden })
const url = (q: string) => `/profiles/search/by-verified-account?${q}`

/** The harness app with a github claim on alice, and a profile record that can carry hiddenSections. */
function build(opts: { hiddenSections?: unknown; failRead?: boolean; accounts?: VerifiedAccount[] } = {}) {
  const s = setup()
  const base = s.deps.resolver.getRecord
  s.deps.resolver = {
    ...s.deps.resolver,
    getRecord: async (i, collection, rkey) => {
      if (collection === 'com.blueyvatar.profile') {
        if (opts.failRead) throw new Error('pds down')
        return opts.hiddenSections === undefined ? {} : { hiddenSections: opts.hiddenSections }
      }
      return base(i, collection, rkey)
    },
  }
  s.index.accounts.set(DID, opts.accounts ?? [acct('github', 'https://github.com/Alice')])
  return { ...s, app: createApp(s.deps) }
}

describe('GET /verified-accounts/services', () => {
  it('lists every platform with its label, for anonymous callers too', async () => {
    const { app } = setup()
    const res = await app.request('/verified-accounts/services')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.services).toContainEqual({ id: 'github', label: 'GitHub' })
    expect(body.services).toContainEqual({ id: 'x', label: 'X' })
    expect(body.services.every((s: { id: string; label: string }) => s.id && s.label)).toBe(true)
    expect(new Set(body.services.map((s: { id: string }) => s.id)).size).toBe(body.services.length)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })
  it('rejects an unknown key', async () => {
    const { app } = setup()
    expect((await app.request('/verified-accounts/services', { headers: { 'x-api-key': 'nope' } })).status).toBe(401)
  })
})

describe('GET /profiles/search/by-verified-account', () => {
  it('needs an API key in the x-api-key header', async () => {
    const { app } = build()
    for (const init of [undefined, { headers: { 'x-api-key': 'nope' } }]) {
      const res = await app.request(url('username=alice'), init)
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('invalid_key')
    }
    // A secret key in the query string is not accepted, and neither is a website key without the header.
    expect((await app.request(url('username=alice&token=sk_test'))).status).toBe(401)
  })

  it('finds a profile by exact account name, with or without the service', async () => {
    const { app } = build()
    for (const q of ['username=alice&service=github', 'username=alice', 'username=ALICE&service=GitHub', 'username=%40alice&service=github', 'username=https%3A%2F%2Fgithub.com%2Falice&service=github']) {
      const res = await app.request(url(q), { headers: key })
      expect(res.status, q).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const body = await res.json()
      expect(body, q).toEqual({
        page: 1, pageSize: SEARCH_PAGE_SIZE, hasMore: false,
        results: [{ handle: 'alice.test', profileUrl: 'https://bv.test/p/alice.test', service: 'github', label: 'GitHub Alice', url: 'https://github.com/Alice' }],
      })
      expect(JSON.stringify(body)).not.toContain('did:')
    }
  })

  it('does not match prefixes, substrings, other services, or wildcards', async () => {
    const { app } = build()
    for (const q of ['username=ali&service=github', 'username=lice&service=github', 'username=alice&service=x', 'username=ali%25', 'username=*', 'username=%25']) {
      const body = await (await app.request(url(q), { headers: key })).json()
      expect(body.results, q).toEqual([])
    }
  })

  it('keeps youtube and website paths case-sensitive', async () => {
    const id = 'UCabcdefghijklmnopqrstuv'
    const { app } = build({ accounts: [acct('youtube', `https://www.youtube.com/channel/${id}`), acct('website', 'https://Example.com/Me')] })
    expect((await (await app.request(url(`username=${id}&service=youtube`), { headers: key })).json()).results).toHaveLength(1)
    expect((await (await app.request(url(`username=${id.toLowerCase()}&service=youtube`), { headers: key })).json()).results).toEqual([])
  })

  it('validates the parameters', async () => {
    const { app } = build()
    const bad: [string, string][] = [
      ['', 'invalid_query'], ['username=', 'invalid_query'], ['username=%20%20', 'invalid_query'], ['username=a%00b', 'invalid_query'], [`username=${'a'.repeat(201)}`, 'invalid_query'],
      ['username=alice&service=myspace', 'invalid_platform'],
      ['username=alice&page=0', 'invalid_query'], ['username=alice&page=101', 'invalid_query'], ['username=alice&page=x', 'invalid_query'], ['username=alice&page=-1', 'invalid_query'], ['username=alice&page=1.5', 'invalid_query'],
    ]
    for (const [q, code] of bad) {
      const res = await app.request(url(q), { headers: key })
      expect(res.status, q).toBe(400)
      expect((await res.json()).error.code, q).toBe(code)
    }
  })

  it('leaves out hidden claims, hidden profiles, inactive repos, and hidden sections', async () => {
    const found = async (app: ReturnType<typeof build>['app']) => (await (await app.request(url('username=alice'), { headers: key })).json()).results.length
    expect(await found(build().app)).toBe(1)
    expect(await found(build({ accounts: [acct('github', 'https://github.com/Alice', true)] }).app)).toBe(0)
    expect(await found(build({ hiddenSections: ['verifiedAccounts'] }).app)).toBe(0)
    expect(await found(build({ hiddenSections: ['wallets', 'links'] }).app)).toBe(1)
    const hiddenProfile = build()
    hiddenProfile.index.rules.set(DID, { ...PUBLIC_VISIBILITY, hiddenProfile: true })
    expect(await found(hiddenProfile.app)).toBe(0)
    const inactive = build()
    inactive.index.inactive.add(DID)
    expect(await found(inactive.app)).toBe(0)
  })

  it('fails closed when the profile record cannot be read', async () => {
    const { app } = build({ failRead: true })
    const res = await app.request(url('username=alice'), { headers: key })
    expect(res.status).toBe(200)
    expect((await res.json()).results).toEqual([])
  })

  it('follows the profile visibility rules and answers the same shape for every miss', async () => {
    const keyedOnly = build()
    keyedOnly.index.rules.set(DID, { ...PUBLIC_VISIBILITY, keyedOnly: true })
    expect((await (await keyedOnly.app.request(url('username=alice'), { headers: key })).json()).results).toHaveLength(1)
    const domains = build()
    domains.index.rules.set(DID, { ...PUBLIC_VISIBILITY, domainAllowlist: ['only.example'] })
    const miss = await domains.app.request(url('username=alice'), { headers: key })
    expect(miss.status).toBe(200)
    expect(await miss.json()).toEqual({ page: 1, pageSize: SEARCH_PAGE_SIZE, hasMore: false, results: [] })
    expect((await (await domains.app.request(url('username=alice'), { headers: { ...key, origin: 'https://only.example' } })).json()).results).toHaveLength(1)
  })

  it('applies the Free plan cap on verified accounts in the JSON', async () => {
    const claims = ['a', 'b', 'c', 'd', 'alice'].map((n) => acct('github', `https://github.com/${n}`))
    const s = build({ accounts: claims })
    s.deps.licenses = new MemoryLicenseStore([lic('sk_free', 'secret', 'LF', 'free'), lic('sk_plus', 'secret', 'LP', 'plus')])
    const app = createApp(s.deps)
    // The fifth claim is past the Free cap of 4, so the Free key's profile JSON does not show it either.
    expect((await (await app.request(url('username=alice'), { headers: { 'x-api-key': 'sk_free' } })).json()).results).toEqual([])
    expect((await (await app.request(url('username=d'), { headers: { 'x-api-key': 'sk_free' } })).json()).results).toHaveLength(1)
    expect((await (await app.request(url('username=alice'), { headers: { 'x-api-key': 'sk_plus' } })).json()).results).toHaveLength(1)
  })

  it('pages ten results at a time', async () => {
    const s = build()
    const dids = Array.from({ length: 12 }, (_, i) => `did:plc:user${String(i).padStart(2, '0')}`)
    for (const d of dids) s.index.accounts.set(d, [acct('github', 'https://github.com/alice')])
    s.index.accounts.delete(DID)
    s.deps.resolver.resolveIdentity = async (id) => ({ ...ident, did: id.value, handle: `${id.value.slice(-6)}.test` })
    const app = createApp(s.deps)
    const p1 = await (await app.request(url('username=alice&service=github'), { headers: key })).json()
    expect(p1.results).toHaveLength(10)
    expect(p1.hasMore).toBe(true)
    const p2 = await (await app.request(url('username=alice&service=github&page=2'), { headers: key })).json()
    expect(p2.results).toHaveLength(2)
    expect(p2.hasMore).toBe(false)
    expect(new Set([...p1.results, ...p2.results].map((r: { handle: string }) => r.handle)).size).toBe(12)
    expect((await (await app.request(url('username=alice&service=github&page=3'), { headers: key })).json()).results).toEqual([])
  })

  it('has its own per-key limit, counted for every call', async () => {
    const { app } = build()
    for (let i = 0; i < SEARCH_KEY_LIMIT; i++) expect((await app.request(url('username=nobody'), { headers: key })).status).toBe(200)
    const res = await app.request(url('username=nobody'), { headers: key })
    expect(res.status).toBe(429)
    expect((await res.json()).error.code).toBe('rate_limited')
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
    expect(res.headers.get('x-rate-limit-limit')).toBe(String(SEARCH_KEY_LIMIT))
    expect(res.headers.get('x-rate-limit-remaining')).toBe('0')
    // Another key has its own window, and the other routes are not affected.
    expect((await app.request(url('username=alice'), { headers: { 'x-api-key': 'sk_biz' } })).status).toBe(200)
    expect((await app.request('/verified-accounts/services', { headers: key })).status).toBe(200)
  })
})
