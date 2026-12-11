/**
 * atproto apps that blueyvatar can recognize without a sign-in (issue #155).
 *
 * The signed-in DID is already proven, so an account on another atproto app is the same identity.
 * An app counts as linked when the user's repo holds records in one of that app's collections,
 * which `com.atproto.repo.describeRepo` lists. Names, URLs, and NSIDs are recorded with their
 * sources in docs/research/atproto-apps-v1.md.
 */

import { PDS_JSON_MAX_BYTES, discardBody, guardedFetch, readJsonCapped } from './untrusted-fetch.js'
import { parseSafeHttpsUrl } from './verification/safe-url.js'

export interface AtprotoApp {
  id: string
  name: string
  url: string
  description: string
  /** A collection matches when it equals an entry that has no trailing dot, or starts with an entry that ends in a dot. */
  collections: readonly string[]
}

export const ATPROTO_APPS: readonly AtprotoApp[] = [
  { id: 'bluesky', name: 'Bluesky', url: 'https://bsky.app', description: 'Social network.', collections: ['app.bsky.feed.post'] },
  { id: 'tangled', name: 'Tangled', url: 'https://tangled.org', description: 'Federated code forge.', collections: ['sh.tangled.', 'org.tangled.'] },
  { id: 'whitewind', name: 'WhiteWind', url: 'https://whtwnd.com', description: 'Markdown blogging.', collections: ['com.whtwnd.'] },
  { id: 'leaflet', name: 'Leaflet', url: 'https://leaflet.pub', description: 'Social publishing for blogs and newsletters.', collections: ['pub.leaflet.'] },
  { id: 'pckt', name: 'pckt', url: 'https://pckt.blog', description: 'Distraction-free blogging.', collections: ['blog.pckt.'] },
  { id: 'frontpage', name: 'Frontpage', url: 'https://frontpage.fyi', description: 'Federated link aggregator.', collections: ['fyi.unravel.frontpage.'] },
  { id: 'smokesignal', name: 'Smoke Signal', url: 'https://smokesignal.events', description: 'Event discovery and RSVPs.', collections: ['events.smokesignal.'] },
  { id: 'linkat', name: 'Linkat', url: 'https://linkat.blue', description: 'Link in bio, stored in your PDS.', collections: ['blue.linkat.'] },
  { id: 'grain', name: 'Grain', url: 'https://grain.social', description: 'Photo galleries.', collections: ['social.grain.'] },
  { id: 'bookhive', name: 'BookHive', url: 'https://bookhive.buzz', description: 'Book tracking.', collections: ['buzz.bookhive.'] },
  { id: 'teal', name: 'teal.fm', url: 'https://teal.fm', description: 'Music listening history.', collections: ['fm.teal.'] },
  { id: 'semble', name: 'Semble', url: 'https://semble.so', description: 'Collecting and connecting web pages.', collections: ['network.cosmik.'] },
]

const matches = (app: AtprotoApp, collection: string): boolean =>
  app.collections.some((c) => (c.endsWith('.') ? collection.startsWith(c) : collection === c))

/** Apps with at least one matching collection, in catalog order. Anything that is not a string is ignored. */
export function detectAtprotoApps(collections: readonly unknown[]): AtprotoApp[] {
  const list = collections.filter((c): c is string => typeof c === 'string')
  return ATPROTO_APPS.filter((app) => list.some((c) => matches(app, c)))
}

export interface RepoCollectionsOptions {
  pds: string
  did: string
  fetch?: typeof globalThis.fetch
  timeoutMs?: number
}

const defaultFetch = guardedFetch()

/**
 * The collections in a repo, from the PDS's public `com.atproto.repo.describeRepo`.
 * Only a public https endpoint is contacted, a redirect is an error, and the body is capped.
 * Throws on a network error or a non-OK status, so callers decide how to fall back.
 */
export async function fetchRepoCollections(o: RepoCollectionsOptions): Promise<string[]> {
  const base = parseSafeHttpsUrl(o.pds)
  if (!base) throw new Error('describeRepo: PDS endpoint is not a public https origin')
  const url = new URL('/xrpc/com.atproto.repo.describeRepo', base)
  url.searchParams.set('repo', o.did)
  const res = await (o.fetch ?? defaultFetch)(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 5000), redirect: 'manual' })
  if (!res.ok) {
    discardBody(res)
    throw new Error(`describeRepo returned ${res.status}`)
  }
  const body = (await readJsonCapped(res, PDS_JSON_MAX_BYTES)) as { collections?: unknown }
  return Array.isArray(body.collections) ? body.collections.filter((c): c is string => typeof c === 'string') : []
}

/** Detected apps for a repo. Returns an empty list when the PDS cannot be read. */
export async function detectAtprotoAppsForRepo(o: RepoCollectionsOptions): Promise<AtprotoApp[]> {
  try {
    return detectAtprotoApps(await fetchRepoCollections(o))
  } catch {
    return []
  }
}
