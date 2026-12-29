import { describe, expect, it, vi } from 'vitest'
import { MAX_PAGE, PAGE_SIZE, buildAccountListQuery, listAccounts, listHref, parseAccountSearch, parsePage } from './search'

const DID = `did:plc:${'a'.repeat(24)}`

describe('account search input', () => {
  it('treats a DID as an exact lookup', () => {
    expect(parseAccountSearch({ q: `  ${DID} ` })).toEqual({ kind: 'did', did: DID })
  })
  it('lowercases handles and drops a leading @', () => {
    const r = parseAccountSearch({ q: '@Alice.Example' })
    expect(r).toMatchObject({ kind: 'list', filter: { handlePrefix: 'alice.example' }, searching: true })
  })
  it('refuses email-shaped input without echoing it back', () => {
    const r = parseAccountSearch({ q: 'person@example.com' })
    expect(r.kind === 'list' && r.error).toMatch(/Email search is not available/)
    expect(r.kind === 'list' && r.filter.handlePrefix).toBeUndefined()
  })
  it('needs at least three handle characters', () => {
    const r = parseAccountSearch({ q: 'al' })
    expect(r.kind === 'list' && r.error).toMatch(/at least 3/)
  })
  it('rejects characters a handle cannot contain', () => {
    const r = parseAccountSearch({ q: 'al%_ice' })
    expect(r.kind === 'list' && r.error).toMatch(/Handles use letters/)
  })
  it('accepts known tiers and statuses only', () => {
    expect(parseAccountSearch({ tier: 'plus', status: 'past_due' })).toMatchObject({ filter: { tier: 'plus', status: 'past_due' } })
    expect(parseAccountSearch({ tier: 'pro' })).toMatchObject({ error: 'Unknown license tier.' })
    expect(parseAccountSearch({ status: 'deleted' })).toMatchObject({ error: 'Unknown license status.' })
  })
  it('stays within the page cap', () => {
    expect(parsePage(undefined)).toBe(1)
    expect(parsePage('0')).toBe(1)
    expect(parsePage('abc')).toBe(1)
    expect(parsePage(String(MAX_PAGE))).toBe(MAX_PAGE)
    expect(parsePage(String(MAX_PAGE + 1))).toBeNull()
  })
})

describe('account list query', () => {
  it('passes the handle prefix and the offset for the page as parameters', () => {
    const q = buildAccountListQuery({ handlePrefix: 'bob', tier: 'business' }, 3)
    expect(q.values).toEqual(['bob%', 'business', PAGE_SIZE + 1, 2 * PAGE_SIZE])
  })
  it('fetches one extra row so the next page is detected', () => {
    const q = buildAccountListQuery({}, 1)
    expect(q.values).toEqual([PAGE_SIZE + 1, 0])
  })
  it('keeps values out of the SQL text', () => {
    const q = buildAccountListQuery({ handlePrefix: "x'; drop table repos; --" }, 1)
    expect(q.text).not.toContain('drop table')
    expect(q.values[0]).toBe("x'; drop table repos; --%")
  })
  it('reports whether a next page exists and drops the extra row', async () => {
    const rows = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({ did: `did:plc:${i}` }))
    const pool = { query: vi.fn().mockResolvedValue({ rows }) }
    const r = await listAccounts(pool as never, {}, 1)
    expect(r.hasNext).toBe(true)
    expect(r.rows).toHaveLength(PAGE_SIZE)
  })
  it('keeps filters when linking to another page', () => {
    expect(listHref({ handlePrefix: 'bob', status: 'past_due' }, 2)).toBe('/admin/accounts?q=bob&status=past_due&page=2')
    expect(listHref({}, 1)).toBe('/admin/accounts')
  })
})
