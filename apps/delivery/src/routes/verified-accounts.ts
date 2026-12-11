import { createHash } from 'node:crypto'
import { entitlementsFor } from '@blueyvatar/core'
import { parseHiddenSections } from '@blueyvatar/core/profile-sections'
import { PLATFORMS, PLATFORM_LABELS, claimLabel, isPlatform, normalizeClaim } from '@blueyvatar/core/verification'
import type { Hono } from 'hono'
import type { Ctx } from '../context.js'
import { fail, type AppEnv } from '../http.js'
import type { AccountQuery } from '../store.js'

/** Results per page. Fixed so a client cannot ask for a bulk dump. */
export const SEARCH_PAGE_SIZE = 10
/** Highest page number accepted. */
export const SEARCH_MAX_PAGE = 100
/** Searches one API key may run per window. */
export const SEARCH_KEY_LIMIT = 30
export const SEARCH_WINDOW_SECONDS = 60
/** Longest username accepted, before normalization. */
const MAX_USERNAME = 200

/** Claim uris whose path is case-sensitive. Every other platform compares case-insensitively. */
const CASE_SENSITIVE = new Set(['website', 'youtube'])

/** The exact claims a username could stand for. A name that does not fit a platform's rules produces no query for it. */
function queriesFor(username: string, service: string | undefined): AccountQuery[] {
  const out: AccountQuery[] = []
  const seen = new Set<string>()
  for (const platform of service ? [service] : PLATFORMS) {
    const n = normalizeClaim(platform, username)
    if (!n.ok) continue
    const key = `${n.value.platform} ${n.value.uri}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ platform: n.value.platform, uri: n.value.uri, ci: !CASE_SENSITIVE.has(n.value.platform) })
  }
  return out
}

export function mountVerifiedAccounts(app: Hono<AppEnv>, ctx: Ctx): void {
  const { deps, logger, profileBase, entitleOrFail } = ctx

  // The platforms a verified account can be on: ids as they appear in profile JSON, and display labels.
  app.get('/verified-accounts/services', async (c) => {
    const entitled = await entitleOrFail(c)
    if (!entitled.ok) return entitled.res
    const e = entitled.e
    c.header('cache-control', 'private, max-age=3600')
    return c.json({ services: PLATFORMS.map((id) => ({ id, label: PLATFORM_LABELS[id] ?? id })) })
  })

  // Reverse lookup: which profile has this verified account (issue #292). Needs an API key sent in the
  // x-api-key header (any plan), has its own per-key window, matches the full account name exactly, and
  // returns only claims that are attested, not hidden, and visible in the profile JSON for the caller's plan.
  app.get('/profiles/search/by-verified-account', async (c) => {
    const entitled = await entitleOrFail(c)
    if (!entitled.ok) return entitled.res
    const e = entitled.e
    c.header('cache-control', 'private, no-store')
    const rawKey = c.req.header('x-api-key')
    if (!e.licenseId || rawKey === undefined) return fail(c, 401, 'invalid_key', 'Send an API key in the x-api-key header')

    // One bucket per key (hashed, so the key itself never reaches the limiter), counted on every call.
    const bucket = `search:${createHash('sha256').update(rawKey, 'utf8').digest('hex').slice(0, 32)}`
    const win = await deps.limiter.hit(bucket, SEARCH_KEY_LIMIT, SEARCH_WINDOW_SECONDS)
    if (win.exceeded) {
      // The headers describe the search window that rejected this call, not the plan window entitle() wrote.
      c.header('x-rate-limit-limit', String(win.limit))
      c.header('x-rate-limit-remaining', String(win.remaining))
      c.header('x-rate-limit-reset', String(win.reset))
      c.header('retry-after', String(Math.max(1, win.reset - Math.floor(Date.now() / 1000))))
      return fail(c, 429, 'rate_limited', `Search limit reached: ${SEARCH_KEY_LIMIT} requests per ${SEARCH_WINDOW_SECONDS} seconds per key`)
    }

    const username = (c.req.query('username') ?? '').trim()
    // eslint-disable-next-line no-control-regex
    if (!username || username.length > MAX_USERNAME || /[\u0000-\u001f\u007f]/.test(username)) {
      return fail(c, 400, 'invalid_query', `username is required and must be 1 to ${MAX_USERNAME} characters with no control characters`)
    }
    const service = c.req.query('service')?.toLowerCase()
    if (service !== undefined && !isPlatform(service)) return fail(c, 400, 'invalid_platform', 'service must be an id from GET /verified-accounts/services')
    const pageRaw = c.req.query('page') ?? '1'
    const page = /^\d{1,3}$/.test(pageRaw) ? Number(pageRaw) : 0
    if (page < 1 || page > SEARCH_MAX_PAGE) return fail(c, 400, 'invalid_query', `page must be a whole number from 1 to ${SEARCH_MAX_PAGE}`)

    const queries = queriesFor(username, service)
    // Ask for one extra row to learn whether another page exists.
    const rows = queries.length ? await deps.index.searchVerifiedAccounts(queries, SEARCH_PAGE_SIZE + 1, (page - 1) * SEARCH_PAGE_SIZE) : []
    const hasMore = rows.length > SEARCH_PAGE_SIZE
    const settings = deps.settings.current()
    const cap = entitlementsFor(e.tier, settings).maxVerifiedAccountsInJson

    // The profile's own rules decide whether a hit may be shown. Anything that fails a check, or cannot be
    // checked, is left out, so a search never shows more than the profile JSON would show this caller.
    const checked = await Promise.all(rows.slice(0, SEARCH_PAGE_SIZE).map(async (m) => {
      try {
        const identity = await deps.resolver.resolveIdentity({ kind: 'did', value: m.did })
        if (!identity?.handle || !(await deps.index.isRepoActive(identity.did))) return null
        if ((await deps.index.visibility(identity.did)).hiddenProfile) return null
        if (!(await ctx.visibilityAllows(c, identity.did, e))) return null
        const own = await deps.resolver.getRecord(identity, 'com.blueyvatar.profile', 'self')
        if (parseHiddenSections(own?.hiddenSections).includes('verifiedAccounts')) return null
        const list = await deps.index.verifiedAccounts(identity.did)
        const shown = cap === null ? list : list.slice(0, cap)
        if (!shown.some((a) => !a.hidden && a.platform === m.platform && a.uri === m.uri)) return null
        return {
          handle: identity.handle,
          profileUrl: `${profileBase}/p/${identity.handle}`,
          service: m.platform,
          label: claimLabel(m.platform, m.uri),
          url: m.uri,
        }
      } catch (err) {
        logger.warn('verified account search: result skipped after a failed check', { did: m.did, err })
        return null
      }
    }))
    const seen = new Set<string>()
    const results = checked.filter((r): r is NonNullable<typeof r> => r !== null && !seen.has(`${r.handle} ${r.service} ${r.url}`) && !!seen.add(`${r.handle} ${r.service} ${r.url}`))
    return c.json({ page, pageSize: SEARCH_PAGE_SIZE, hasMore, results })
  })
}
