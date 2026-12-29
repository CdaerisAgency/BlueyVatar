import type pg from 'pg'
import { DID_RE } from '@blueyvatar/core/did'
import { TIERS, type Tier } from '@blueyvatar/core/tiers'

/** Pure helpers for the admin account search and list: reading the query string, and building the parameterized list query. */

export const PAGE_SIZE = 50
export const MAX_PAGE = 100
export const LICENSE_STATUSES = ['active', 'past_due', 'suspended', 'canceled'] as const
export type LicenseStatus = (typeof LICENSE_STATUSES)[number]

const HANDLE_RE = /^[a-z0-9.-]+$/

export interface AccountFilter {
  /** Handle prefix (lowercase, no leading @). Exact handles match too. */
  handlePrefix?: string
  tier?: Tier
  status?: LicenseStatus
}

export type ParsedSearch =
  | { kind: 'did'; did: string }
  | { kind: 'list'; filter: AccountFilter; page: number; searching: boolean; error?: string }

export interface SearchInput {
  q?: string
  tier?: string
  status?: string
  page?: string
}

/** Reads the query string. Only exact DIDs and handles are searchable, email is refused, and page numbers stay in 1..MAX_PAGE. */
export function parseAccountSearch(input: SearchInput): ParsedSearch {
  const q = (input.q ?? '').trim()
  const raw = q.replace(/^@/, '')
  if (raw && DID_RE.test(raw)) return { kind: 'did', did: raw }
  const filter: AccountFilter = {}
  const errors: string[] = []
  if (raw) {
    if (raw.includes('@')) errors.push('Email search is not available. Search by DID or handle.')
    else if (!HANDLE_RE.test(raw.toLowerCase())) errors.push('Handles use letters, digits, dots, and hyphens. Enter a DID or a handle.')
    else if (raw.length < 3) errors.push('Enter at least 3 characters of a handle.')
    else filter.handlePrefix = raw.toLowerCase()
  }
  const tier = input.tier ?? ''
  if (tier) {
    if ((TIERS as readonly string[]).includes(tier)) filter.tier = tier as Tier
    else errors.push('Unknown license tier.')
  }
  const status = input.status ?? ''
  if (status) {
    if ((LICENSE_STATUSES as readonly string[]).includes(status)) filter.status = status as LicenseStatus
    else errors.push('Unknown license status.')
  }
  const page = parsePage(input.page)
  if (page === null) errors.push(`Results stop at page ${MAX_PAGE}. Narrow the search.`)
  const searching = Boolean(filter.handlePrefix || filter.tier || filter.status)
  return { kind: 'list', filter, page: page ?? 1, searching: searching || Boolean(input.page && input.page !== '1'), error: errors[0] }
}

/** Page 1 when absent or not a whole number. Null when past the cap. */
export function parsePage(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return 1
  const n = Number(raw)
  if (!Number.isSafeInteger(n) || n < 1) return 1
  return n > MAX_PAGE ? null : n
}

export interface ListQuery {
  text: string
  values: unknown[]
}

/**
 * One row per indexed account, newest sync first. Personal licenses only (org licenses are shown on the detail page).
 * Fetches one extra row so the caller knows whether a next page exists.
 */
export function buildAccountListQuery(filter: AccountFilter, page: number): ListQuery {
  const values: unknown[] = []
  const where: string[] = []
  if (filter.handlePrefix) {
    values.push(`${filter.handlePrefix}%`)
    where.push(`lower(r.handle) LIKE $${values.length}`)
  }
  if (filter.tier) {
    values.push(filter.tier)
    where.push(`l.tier = $${values.length}`)
  }
  if (filter.status) {
    values.push(filter.status)
    where.push(`l.status = $${values.length}`)
  }
  values.push(PAGE_SIZE + 1)
  const limit = values.length
  values.push((page - 1) * PAGE_SIZE)
  const offset = values.length
  const text = `
    SELECT r.did, r.handle, r.active, r.status, r.updated_at, l.tier, l.status AS license_status,
           (SELECT count(*)::int FROM images i WHERE i.did = r.did) AS image_count,
           (SELECT count(*)::int FROM reports p WHERE p.target_did = r.did AND p.status = 'open') AS open_reports,
           (SELECT max(w.last_used_at) FROM web_session w WHERE w.did = r.did) AS last_seen
      FROM repos r
      LEFT JOIN LATERAL (
        SELECT tier, status FROM licenses WHERE owner = r.did AND org_id IS NULL ORDER BY created_at DESC LIMIT 1
      ) l ON true
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY r.updated_at DESC, r.did
     LIMIT $${limit} OFFSET $${offset}`
  return { text, values }
}

export interface AccountListRow {
  did: string
  handle: string | null
  active: boolean
  status: string | null
  updated_at: Date
  tier: Tier | null
  license_status: LicenseStatus | null
  image_count: number
  open_reports: number
  last_seen: Date | null
}

export async function listAccounts(pool: Pick<pg.Pool, 'query'>, filter: AccountFilter, page: number): Promise<{ rows: AccountListRow[]; hasNext: boolean }> {
  const q = buildAccountListQuery(filter, page)
  const res = await pool.query<AccountListRow>(q.text, q.values)
  const hasNext = res.rows.length > PAGE_SIZE
  return { rows: res.rows.slice(0, PAGE_SIZE), hasNext }
}

/** Link to the list that keeps the current filters and moves to a page. */
export function listHref(filter: AccountFilter, page: number): string {
  const p = new URLSearchParams()
  if (filter.handlePrefix) p.set('q', filter.handlePrefix)
  if (filter.tier) p.set('tier', filter.tier)
  if (filter.status) p.set('status', filter.status)
  if (page > 1) p.set('page', String(page))
  const s = p.toString()
  return s ? `/admin/accounts?${s}` : '/admin/accounts'
}
