import { isSha256Hex } from '@blueyvatar/core'
import { fetchGravatar, fetchLibravatar, parseImportSource, suggestedRating, type ImportSource } from './import'
import { fetchBlueskyAvatar, repoSession, RepoError } from './repo'
import type { ImageMime } from './records'
import { getStore } from './store'
import type { Rating } from '@blueyvatar/core'
import { TtlCache } from './host-cache'

export type Loaded = { source: ImportSource; hash?: string; bytes: Uint8Array; mime: ImageMime; suggested: Rating | null }

/** Fetched images, kept a few minutes so the preview, its image request, and the confirm share one download. */
const stash = new TtlCache<Loaded>(5 * 60 * 1000, 8)

/** Parse `bluesky`, `gravatar:{hash}`, or `libravatar:{hash}`. */
export function parseSourceParam(raw: string): { source: ImportSource; hash?: string } | null {
  const [name = '', hash] = raw.split(':')
  const source = parseImportSource(name)
  if (!source) return null
  if (source === 'bluesky') return hash === undefined ? { source } : null
  return hash !== undefined && isSha256Hex(hash) ? { source, hash } : null
}

/** Email hashes must already be linked to this account. A kept copy is served only after that check. `fresh` skips the kept copy and fetches again. */
export async function loadImport(did: string, raw: string, opts: { fresh?: boolean } = {}): Promise<Loaded> {
  const parsed = parseSourceParam(raw)
  if (!parsed) throw new RepoError('Unknown import source.')
  if (parsed.hash !== undefined) {
    const links = await getStore().links.list(did)
    if (!links.some((l) => l.emailHash === parsed.hash)) throw new RepoError('That email is not linked to your account.')
  }
  const key = `${did}\n${raw}`
  const kept = opts.fresh ? undefined : stash.get(key)
  if (kept) return kept.value
  const img = await fetchImport(did, parsed)
  stash.set(key, img)
  return img
}

/** Drops the kept copy of an import, once it has been saved. */
export function forgetImport(did: string, raw: string): void {
  stash.delete(`${did}\n${raw}`)
}

async function fetchImport(did: string, parsed: { source: ImportSource; hash?: string }): Promise<Loaded> {
  if (parsed.source === 'bluesky') {
    const a = await fetchBlueskyAvatar(await repoSession(did))
    return { source: 'bluesky', bytes: a.bytes, mime: a.mime, suggested: suggestedRating('bluesky', a.labels) }
  }
  const r = await (parsed.source === 'gravatar' ? fetchGravatar : fetchLibravatar)(parsed.hash!)
  if (!r.ok) throw new RepoError(r.error)
  return { source: parsed.source, hash: parsed.hash, bytes: r.value.bytes, mime: r.value.mime, suggested: null }
}
