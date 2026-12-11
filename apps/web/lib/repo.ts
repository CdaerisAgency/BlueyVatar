import { cache } from 'react'
import type { OAuthSession } from '@atproto/oauth-client-node'
import type { CropParams } from '@blueyvatar/core'
import { oauthClient } from './auth'
import { COPY } from './copy'
import { log, reportError } from './obs'
import { OAuthLockUnavailableError } from './oauth-lock'
import { bskyAvatarBlob, readCapped } from './import'
import { IMAGE_COLLECTION, PROFILE_COLLECTION, canAddImage, labelValues, limitMessage, validateImageBytes, type ImageMime, type NewImageFields } from './records'
import { resolvePlan } from './plan'
import { MAX_BLOB_BYTES, MAX_BLOB_MB } from './upload-limits'
import { trimSlash } from './trim-slash'

/** Shapes of the XRPC responses used here (com.atproto.repo.*). */
export type StrongRef = { uri: string; cid: string }
export type BlobRef = { $type: 'blob'; ref: { $link: string }; mimeType: string; size: number }
export type ImageRecord = {
  image: BlobRef
  alt?: string
  labels?: unknown
  /** Deprecated: no longer written. Old records may carry it; readers ignore it. */
  license?: string
  isDefault?: boolean
  /** Square region of the full original to show, in 1/10000 units (spec section 5). Absent means the center crop. */
  crop?: CropParams
  /** `gallery` for gallery images. Absent means avatar. */
  purpose?: string
  caption?: string
  sort?: number
  createdAt: string
}
export type ProfileRecord = {
  defaultImage?: StrongRef
  jobTitle?: string
  company?: string
  location?: string
  pronouns?: string
  pronunciation?: string
  timezone?: string
  interests?: string[]
  backgroundColor?: string
  languages?: { tag: string; primary?: boolean }[]
  socialLinks?: { label?: string; url: string }[]
  wallets?: { chain: string; address: string; label?: string; visible?: boolean }[]
  hiddenSections?: string[]
  /** Header image (issue #289). The blob is already 3:1 and at most 1500 by 500 pixels. */
  headerImage?: { image: BlobRef; alt: string; labels?: unknown; textColor?: string }
  /** Contact info (issue #290). Each value shows only when its Shown flag is true. */
  contact?: { phone?: string; phoneShown?: boolean; email?: string; emailShown?: boolean; contactFormUrl?: string; contactFormShown?: boolean; calendarUrl?: string; calendarShown?: boolean }
  createdAt: string
  [k: string]: unknown
}
export type StoredImage = { uri: string; cid: string; rkey: string; value: ImageRecord }
/** A stored image's label: its alt text, or the day it was added. */
export const imageName = (i: StoredImage | undefined): string => (i ? i.value.alt || `Image from ${i.value.createdAt.slice(0, 10)}` : 'Image missing')

export class RepoError extends Error {}
/** The message a page shows when reading the repository failed. A RepoError is expected; anything else is reported. */
export function readFailureMessage(err: unknown): string {
  if (err instanceof RepoError) return err.message
  reportError('repository read failed', err)
  return 'Could not read your repository.'
}
/** The stored link to the person's atproto account cannot be restored. They need to sign in again. */
export class SessionExpiredError extends RepoError {}

/**
 * The non-secret facts about why a restore failed: the class names (atproto errors do not set `name`) and the HTTP
 * status and OAuth error code (for example invalid_grant) when the error or its cause carries them. Never the message
 * or description, which can hold token fragments.
 */
function restoreCause(err: unknown): Record<string, string | number | undefined> {
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length <= 64 ? v : undefined)
  const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)
  const cls = (v: unknown): string => (typeof v === 'object' && v !== null ? (v.constructor?.name ?? 'object') : typeof v)
  const e = (typeof err === 'object' && err !== null ? err : {}) as { status?: unknown; error?: unknown; cause?: unknown }
  const c = (typeof e.cause === 'object' && e.cause !== null ? e.cause : {}) as { status?: unknown; error?: unknown }
  return {
    errorName: cls(err),
    causeName: e.cause === undefined ? undefined : cls(e.cause),
    status: num(e.status) ?? num(c.status),
    error: str(e.error) ?? str(c.error),
  }
}

function hasLockCause(err: unknown): boolean {
  for (let e: unknown = err, i = 0; e && i < 5; i++, e = (e as { cause?: unknown }).cause) if (e instanceof OAuthLockUnavailableError) return true
  return false
}

/**
 * DIDs whose session lock could not be had during the current server request. One render can restore the session
 * several times (the page, SignedInAs, viewerFor, homeServerHost), and each xrpc call takes the lock again. After one
 * wait ended in a lock failure, later restores in the same request fail at once instead of waiting again (issue #420).
 * Outside a request, React gives a fresh set per call, so nothing is remembered.
 */
const lockFailuresThisRequest = cache(() => new Set<string>())

/** Restores the stored OAuth session for the signed-in DID. Throws RepoError if it is gone. */
export async function repoSession(did: string): Promise<OAuthSession> {
  const lockFailures = lockFailuresThisRequest()
  if (lockFailures.has(did)) throw new RepoError(COPY.session.busy)
  try {
    return await (await oauthClient()).restore(did)
  } catch (err) {
    // The session is fine. Another request holds the account's lock, so ask for a retry, not a new sign-in.
    if (hasLockCause(err)) {
      lockFailures.add(did)
      log.warn('oauth lock unavailable', { did })
      throw new RepoError(COPY.session.busy)
    }
    log.warn('oauth restore failed', { did, ...restoreCause(err) })
    throw new SessionExpiredError(COPY.session.expired)
  }
}

export async function xrpc<T>(session: OAuthSession, method: 'GET' | 'POST', nsid: string, opts: { params?: Record<string, string>; body?: unknown } = {}): Promise<T> {
  // The account's lock already failed in this request, so do not wait for it again (issue #420).
  if (lockFailuresThisRequest().has(session.did)) throw new RepoError(COPY.session.busy)
  const qs = opts.params ? `?${new URLSearchParams(opts.params)}` : ''
  const res = await session
    .fetchHandler(`/xrpc/${nsid}${qs}`, {
      method,
      ...(opts.body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts.body) } : {}),
    })
    .catch((err: unknown) => {
      // The client takes the account's lock on every request. The session is fine, so ask for a retry, and make later
      // restores in this request fail at once instead of waiting again.
      if (hasLockCause(err)) {
        lockFailuresThisRequest().add(session.did)
        log.warn('oauth lock unavailable', { did: session.did, during: 'request' })
        throw new RepoError(COPY.session.busy)
      }
      throw err
    })
  if (!res.ok) {
    // A non-JSON error body has no message: the status message below is used.
    const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
    throw new RepoError(err.error ?? `Your Bluesky account's home server returned an error (${res.status})`)
  }
  return (await res.json()) as T
}

export const rkeyOf = (uri: string): string => uri.slice(uri.lastIndexOf('/') + 1)

/** Pages of image records read before the listing is treated as broken. An account needs only a few. */
const MAX_IMAGE_PAGES = 50

async function listImageRecords(session: OAuthSession): Promise<StoredImage[]> {
  const byUri = new Map<string, StoredImage>()
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < MAX_IMAGE_PAGES; page++) {
    const r = await xrpc<{ cursor?: string; records: { uri: string; cid: string; value: ImageRecord }[] }>(session, 'GET', 'com.atproto.repo.listRecords', {
      params: { repo: session.did, collection: IMAGE_COLLECTION, limit: '100', ...(cursor ? { cursor } : {}) },
    })
    for (const x of r.records) byUri.set(x.uri, { uri: x.uri, cid: x.cid, rkey: rkeyOf(x.uri), value: x.value })
    // Stop at the last page, an empty page, or a cursor already seen (the server is repeating a page).
    if (!r.cursor || r.records.length === 0 || seen.has(r.cursor)) return [...byUri.values()]
    seen.add(r.cursor)
    cursor = r.cursor
  }
  throw new RepoError("Your Bluesky account's home server returned more image pages than blueyvatar reads.")
}

/** Avatar records only. Gallery images stay out of the avatar list, its limit, and the default toggle. */
export async function listImages(session: OAuthSession): Promise<StoredImage[]> {
  return (await listImageRecords(session)).filter((x) => (x.value.purpose ?? 'avatar') === 'avatar')
}

/** Gallery records only, in no particular order. See lib/gallery.ts for ordering. */
export async function listGalleryRecords(session: OAuthSession): Promise<StoredImage[]> {
  return (await listImageRecords(session)).filter((x) => x.value.purpose === 'gallery')
}

export async function getProfile(session: OAuthSession): Promise<{ cid: string; value: ProfileRecord } | null> {
  const res = await session.fetchHandler(
    `/xrpc/com.atproto.repo.getRecord?${new URLSearchParams({ repo: session.did, collection: PROFILE_COLLECTION, rkey: 'self' })}`,
  )
  if (res.ok) return (await res.json()) as { cid: string; value: ProfileRecord }
  // A non-JSON error body has no code: the status message below is used.
  const err = (await res.json().catch(() => ({}))) as { error?: string }
  if (err.error === 'RecordNotFound') return null
  throw new RepoError(err.error ?? `Your Bluesky account's home server returned an error (${res.status})`)
}

export async function uploadBlob(session: OAuthSession, bytes: Uint8Array, mime: ImageMime): Promise<BlobRef> {
  const res = await session.fetchHandler('/xrpc/com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers: { 'content-type': mime },
    body: bytes as BodyInit,
  })
  if (!res.ok) throw new RepoError("Your Bluesky account's home server rejected the upload.")
  return ((await res.json()) as { blob: BlobRef }).blob
}

export function createImage(session: OAuthSession, record: ImageRecord): Promise<StrongRef> {
  return xrpc<StrongRef>(session, 'POST', 'com.atproto.repo.createRecord', { body: { repo: session.did, collection: IMAGE_COLLECTION, record: { $type: IMAGE_COLLECTION, ...record } } })
}

export async function putProfile(session: OAuthSession, record: ProfileRecord, swapRecord?: string): Promise<void> {
  await xrpc(session, 'POST', 'com.atproto.repo.putRecord', {
    body: { repo: session.did, collection: PROFILE_COLLECTION, rkey: 'self', record: { $type: PROFILE_COLLECTION, ...record }, ...(swapRecord ? { swapRecord } : {}) },
  })
}

type Write = Record<string, unknown>

/**
 * Make one image the default: every image record gets isDefault set to match and the profile's
 * defaultImage strongRef points at it. One applyWrites call keeps them consistent.
 */
export async function setDefaultImage(session: OAuthSession, target: StoredImage): Promise<void> {
  const images = await listImages(session)
  const writes: Write[] = []
  for (const img of images) {
    const want = img.rkey === target.rkey
    if ((img.value.isDefault === true) === want) continue
    writes.push({ $type: 'com.atproto.repo.applyWrites#update', collection: IMAGE_COLLECTION, rkey: img.rkey, value: { $type: IMAGE_COLLECTION, ...img.value, isDefault: want } })
  }
  const profile = await getProfile(session)
  // Updating an image changes its CID, so fetch the new CID after the writes for the strongRef.
  const apply = (w: Write[]) => xrpc(session, 'POST', 'com.atproto.repo.applyWrites', { body: { repo: session.did, writes: w } })
  if (writes.length) await apply(writes)
  const fresh = (await listImages(session)).find((i) => i.rkey === target.rkey)
  if (!fresh) throw new RepoError('That image no longer exists.')
  const value: ProfileRecord = { ...(profile?.value ?? { createdAt: new Date().toISOString() }), defaultImage: { uri: fresh.uri, cid: fresh.cid } }
  await putProfile(session, value, profile?.cid)
}

export async function deleteImage(session: OAuthSession, rkey: string): Promise<void> {
  const profile = await getProfile(session)
  await xrpc(session, 'POST', 'com.atproto.repo.deleteRecord', { body: { repo: session.did, collection: IMAGE_COLLECTION, rkey } })
  if (profile?.value.defaultImage && rkeyOf(profile.value.defaultImage.uri) === rkey) {
    const { defaultImage: _gone, ...rest } = profile.value
    await putProfile(session, rest as ProfileRecord, profile.cid)
  }
}

export async function pdsUrl(session: OAuthSession): Promise<string> {
  return (await session.getTokenInfo(false)).aud as string
}

export const blobUrl = (pds: string, did: string, cid: string): string =>
  `${trimSlash(pds)}/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did, cid })}`

/** The CID of the avatar on the user's app.bsky.actor.profile record, or null when there is none (or the profile cannot be read). */
export async function blueskyAvatarCid(session: OAuthSession): Promise<string | null> {
  const rec = await session.fetchHandler(`/xrpc/com.atproto.repo.getRecord?${new URLSearchParams({ repo: session.did, collection: 'app.bsky.actor.profile', rkey: 'self' })}`)
  if (!rec.ok) return null
  const av = ((await rec.json()) as { value?: { avatar?: { ref?: { $link?: unknown } } } }).value?.avatar?.ref?.$link
  return typeof av === 'string' && /^[a-z0-9]{10,100}$/.test(av) ? av : null
}

export const imageLabels = (img: StoredImage): string[] => labelValues(img.value.labels)

/**
 * Upload the blob, create a com.blueyvatar.image record, and make it the default when asked or
 * when it is the first image. Enforces the plan image limit (spec section 11.2).
 */
export async function saveNewImage(session: OAuthSession, bytes: Uint8Array, mime: ImageMime, fields: NewImageFields): Promise<void> {
  const existing = await listImages(session)
  const plan = await resolvePlan(session.did)
  if (!canAddImage(existing.length, plan)) throw new RepoError(limitMessage(plan))
  const blob = await uploadBlob(session, bytes, mime)
  const { alt, labels, crop } = fields
  const isDefault = fields.isDefault || existing.length === 0
  const value: ImageRecord = { image: blob, ...(alt ? { alt } : {}), ...(labels ? { labels } : {}), ...(crop ? { crop } : {}), isDefault, createdAt: new Date().toISOString() }
  const ref = await createImage(session, value)
  if (isDefault) await setDefaultImage(session, { ...ref, rkey: rkeyOf(ref.uri), value })
}

/**
 * Read the user's app.bsky.actor.profile avatar from their own PDS. The blob comes from
 * com.atproto.sync.getBlob on that same PDS, so no other host is contacted.
 */
export async function fetchBlueskyAvatar(session: OAuthSession): Promise<{ bytes: Uint8Array; mime: ImageMime; labels: unknown }> {
  const rec = await session.fetchHandler(`/xrpc/com.atproto.repo.getRecord?${new URLSearchParams({ repo: session.did, collection: 'app.bsky.actor.profile', rkey: 'self' })}`)
  if (!rec.ok) throw new RepoError("Your profile could not be read from your Bluesky account's home server.")
  const value = ((await rec.json()) as { value?: { labels?: unknown } }).value
  const meta = bskyAvatarBlob(value)
  if (!meta.ok) throw new RepoError(meta.error)
  const res = await session.fetchHandler(`/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did: session.did, cid: meta.value.cid })}`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new RepoError("Your Bluesky account's home server did not return your profile avatar.")
  const bytes = await readCapped(res, MAX_BLOB_BYTES)
  if (!bytes) throw new RepoError(`Your profile avatar is larger than ${MAX_BLOB_MB} MB. Upload a smaller file directly instead.`)
  const v = validateImageBytes(bytes)
  if (!v.ok) throw new RepoError(v.error)
  return { bytes, mime: v.value.mime, labels: value?.labels }
}
