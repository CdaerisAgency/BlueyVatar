import { GALLERY_CAPTION_MAX, getPath, parseCrop, purposeOf, ratingFromLabels, readBlobRef, selfLabelValues } from '@blueyvatar/core'

/** Collections the indexer cares about (spec section 4). */
export const COLLECTIONS = {
  image: 'com.blueyvatar.image',
  profile: 'com.blueyvatar.profile',
  claim: 'com.blueyvatar.claim',
  bskyProfile: 'app.bsky.actor.profile',
  bskyLink: 'app.bsky.actor.link',
  tangledProfile: 'org.tangled.actor.profile',
  tangledLegacyProfile: 'sh.tangled.actor.profile',
} as const

export interface IndexWrites {
  upsertImage(row: { did: string; rkey: string; cid: string; mimeType: string; rating: string; isDefault: boolean; purpose: string; caption: string | null; sort: number | null; crop: { x: number; y: number; size: number } | null; createdAt: string }): Promise<void>
  /** Returns the blob CID of the deleted record, when known, so its cached URLs can be purged. */
  deleteImage(did: string, rkey: string): Promise<string | undefined | void>
  upsertProfile(did: string, record: Record<string, unknown>): Promise<void>
  deleteProfile(did: string): Promise<void>
  upsertClaim(did: string, rkey: string, record: Record<string, unknown>): Promise<void>
  deleteClaim(did: string, rkey: string): Promise<void>
  upsertProfileLink(row: { did: string; rkey: string; cid: string; url: string; title: string | null; createdAt: string }): Promise<void>
  deleteProfileLink(did: string, rkey: string): Promise<void>
  /** `status` is Tap's account status (active, deactivated, deleted, suspended, takendown). */
  setRepoStatus(did: string, handle: string | null, active: boolean, status?: string): Promise<void>
  /** Purge cached copies after a change (spec section 9). Without `cids`, purges the repo's indexed images. */
  purgeImages(did: string, cids?: string[], opts?: { warm?: boolean }): Promise<void>
}

interface RecordEvt {
  did: string
  collection: string
  rkey: string
  /** Record CID from Tap. Needed for link records, whose strongRefs pin a CID. */
  cid?: string
  action: 'create' | 'update' | 'delete'
  record?: Record<string, unknown>
}

/** Postgres rejects NUL (\u0000) in text and jsonb. Removes it from strings and keys; returns the same value when nothing changed. */
function stripNul<T>(v: T): T {
  if (typeof v === 'string') return (v.includes('\u0000') ? v.replaceAll('\u0000', '') : v) as T
  if (Array.isArray(v)) { const a = v.map(stripNul); return (a.some((x, i) => x !== v[i]) ? a : v) as T }
  if (v && typeof v === 'object') {
    let changed = false
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) {
      const key = k.replaceAll('\u0000', '')
      const val = stripNul(x)
      if (key !== k || val !== x) changed = true
      out[key] = val
    }
    return (changed ? out : v) as T
  }
  return v
}

/** Longest text Postgres can index in a btree column (claims.uri, claims.platform, link url). Longer keys fail with SQLSTATE 54000. */
export const INDEXED_TEXT_MAX_BYTES = 2000
/** Longest link title kept, in code points. */
const LINK_TITLE_MAX = 300

/** A record's createdAt as an ISO timestamp. Missing, unparseable, or out-of-range values fall back to now, since Postgres rejects them. */
const isoTime = (v: unknown): string => {
  const ms = typeof v === 'string' ? Date.parse(v) : Number.NaN
  const iso = Number.isNaN(ms) ? '' : new Date(ms).toISOString()
  return /^\d{4}-/.test(iso) ? iso : new Date().toISOString()
}

export async function handleRecord(raw: RecordEvt, db: IndexWrites): Promise<void> {
  const evt = raw.record ? { ...raw, record: stripNul(raw.record) } : raw
  const del = evt.action === 'delete'
  switch (evt.collection) {
    case COLLECTIONS.image: {
      // A delete, or an update with no valid image, removes the indexed row so the old image stops serving.
      const blob = del || !evt.record ? null : readBlobRef(getPath(evt.record, 'image'))
      if (del || !evt.record || !blob) {
        const cid = await db.deleteImage(evt.did, evt.rkey)
        await db.purgeImages(evt.did, cid ? [cid] : undefined)
        return
      }
      await db.upsertImage({
        did: evt.did,
        rkey: evt.rkey,
        cid: blob.cid,
        mimeType: blob.mimeType,
        rating: ratingFromLabels(selfLabelValues(getPath(evt.record, 'labels'))),
        isDefault: getPath(evt.record, 'isDefault') === true,
        purpose: purposeOf(evt.record.purpose),
        caption: typeof evt.record.caption === 'string' && evt.record.caption.trim() !== '' ? [...evt.record.caption].slice(0, GALLERY_CAPTION_MAX).join('') : null,
        sort: Number.isSafeInteger(evt.record.sort) && Math.abs(evt.record.sort as number) < 2 ** 31 ? (evt.record.sort as number) : null,
        crop: parseCrop(evt.record.crop),
        createdAt: isoTime(evt.record.createdAt),
      })
      return
    }
    case COLLECTIONS.profile:
      if (del || !evt.record) await db.deleteProfile(evt.did)
      else await db.upsertProfile(evt.did, evt.record)
      return
    case COLLECTIONS.claim:
      if (del || !evt.record) await db.deleteClaim(evt.did, evt.rkey)
      else await db.upsertClaim(evt.did, evt.rkey, evt.record)
      return
    case COLLECTIONS.bskyLink: {
      // Which links show, and in what order, is decided by app.bsky.actor.profile#links. The
      // profile API resolves those refs against this table at read time.
      if (del || !evt.record) {
        await db.deleteProfileLink(evt.did, evt.rkey)
        return
      }
      if (typeof evt.record.url !== 'string' || !evt.cid) return
      // An over-long url is not indexed, so any row this record already had is removed.
      if (Buffer.byteLength(evt.record.url) > INDEXED_TEXT_MAX_BYTES) {
        await db.deleteProfileLink(evt.did, evt.rkey)
        return
      }
      await db.upsertProfileLink({
        did: evt.did,
        rkey: evt.rkey,
        cid: evt.cid,
        url: evt.record.url,
        title: typeof evt.record.title === 'string' ? [...evt.record.title].slice(0, LINK_TITLE_MAX).join('') : null,
        createdAt: isoTime(evt.record.createdAt),
      })
      return
    }
    case COLLECTIONS.tangledProfile:
    case COLLECTIONS.tangledLegacyProfile:
    case COLLECTIONS.bskyProfile:
      // Tangled profiles use the same path: the avatar is read live and only the cache changes.
      // Read live by the delivery API; a change only needs cache purging. A label change
      // (such as !no-unauthenticated) takes effect through the same purge. The Bluesky avatar
      // is not in the images table, so its CID is purged explicitly.
      // The avatar changed or may have, so the purged images are warmed again afterward.
      await db.purgeImages(evt.did, undefined, { warm: true })
      if (evt.record) {
        const avatar = readBlobRef(getPath(evt.record, 'avatar'))
        if (avatar) await db.purgeImages(evt.did, [avatar.cid], { warm: true })
      }
      return
  }
}
