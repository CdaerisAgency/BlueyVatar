/** Builds the sitemap documents from injected sources, so the exclusion rules are testable without Next or Postgres. */
import { absoluteUrl, STATIC_PAGES } from './site'
import { profileCanonical, SITEMAP_MAX_URLS, sitemapIndexXml, urlsetXml, type SitemapEntry } from './seo'
import { bskyLabelCheck, checkLabels, countEligibleProfiles, eligibleProfiles, saveLabelChecks, storedLabelChecks, type LabelCheck, type LabelCheckResult, type SitemapProfile } from './sitemap-store'
import { getPool } from './pool'
import { reportError } from './obs'

export interface SitemapSource {
  count(): Promise<number>
  page(limit: number, offset: number): Promise<SitemapProfile[]>
  /** Stored label results still within their TTL, by DID. */
  stored(dids: string[]): Promise<Map<string, boolean>>
  /** Saves fresh label results, so the next sitemap request reuses them. */
  save(results: Map<string, LabelCheckResult>): Promise<void>
  /** The live Bluesky check, for accounts with no stored result. */
  check: LabelCheck
}

/** The Postgres-backed source. Without DATABASE_URL (local dev) the sitemap lists static pages only. */
export function pgSitemapSource(): SitemapSource {
  const pool = getPool()
  return {
    count: async () => (pool ? countEligibleProfiles(pool) : 0),
    page: async (limit, offset) => (pool ? eligibleProfiles(pool, limit, offset) : []),
    stored: async (dids) => (pool ? storedLabelChecks(pool, dids) : new Map<string, boolean>()),
    save: async (results) => {
      if (pool) await saveLabelChecks(pool, results)
    },
    check: bskyLabelCheck(),
  }
}

const staticEntries = (base: string): SitemapEntry[] => STATIC_PAGES.map((p) => ({ url: absoluteUrl(p, base) }))

/**
 * Label results for these accounts: stored results first, then live checks for the rest. A failed read falls back to live
 * checks for every account, and a failed save is reported. The sitemap is served either way.
 */
async function labelResults(src: SitemapSource, dids: string[]): Promise<Map<string, boolean>> {
  const results = await src.stored(dids).catch((err: unknown) => {
    reportError('sitemap label check read failed', err)
    return new Map<string, boolean>()
  })
  const fresh = await checkLabels(dids.filter((did) => !results.has(did)), src.check)
  await src.save(fresh).catch((err: unknown) => reportError('sitemap label check save failed', err))
  for (const [did, { listed }] of fresh) results.set(did, listed)
  return results
}

async function profileEntries(src: SitemapSource, base: string, limit: number, offset: number): Promise<SitemapEntry[]> {
  const rows = await src.page(limit, offset)
  const listed = await labelResults(src, rows.map((r) => r.did))
  return rows.filter((r) => listed.get(r.did)).map((r) => ({ url: profileCanonical(r.handle, null, base), lastModified: r.updatedAt }))
}

/** /sitemap.xml: one urlset while everything fits in 50,000 URLs, otherwise a sitemap index. */
export async function rootSitemap(src: SitemapSource, base: string, max = SITEMAP_MAX_URLS): Promise<string> {
  const statics = staticEntries(base)
  const total = await src.count()
  if (statics.length + total <= max) return urlsetXml([...statics, ...(await profileEntries(src, base, max, 0))])
  const pages = Math.ceil(total / max)
  return sitemapIndexXml([absoluteUrl('/sitemap/static.xml', base), ...Array.from({ length: pages }, (_, i) => absoluteUrl(`/sitemap/profiles/${i}.xml`, base))])
}

export const staticSitemap = (base: string): string => urlsetXml(staticEntries(base))

/** One page of profile URLs, `page` counted from 0. */
export async function profilesSitemap(src: SitemapSource, base: string, page: number, max = SITEMAP_MAX_URLS): Promise<string> {
  return urlsetXml(await profileEntries(src, base, max, page * max))
}
