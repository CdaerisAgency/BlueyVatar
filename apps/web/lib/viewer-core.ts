/** Pure helpers for showing who is signed in. No server imports, so they are easy to test. */
import { trimSlash } from './trim-slash'

/** What to show for a person: their handle, or the DID when the handle could not be resolved. */
export function displayName(v: { did: string; handle: string | null }): string {
  return v.handle ?? v.did
}

/** One uppercase letter for the avatar fallback. Falls back to "?" when the name has no letter or digit. */
export function avatarInitial(v: { did: string; handle: string | null }): string {
  const m = (v.handle ?? '').match(/[\p{L}\p{N}]/u)
  return m ? m[0].toUpperCase() : '?'
}

/** The header avatar for a person: the delivery service's image for their DID, at menu size. `d=404` makes it answer 404 when they have no avatar, so the menu keeps the letter. Null without a delivery base. */
export function avatarSrcFor(did: string, deliveryBase: string | null | undefined): string | null {
  return deliveryBase ? `${trimSlash(deliveryBase)}/u/${encodeURIComponent(did)}?s=88&d=404` : null
}

export type ViewerPayload = { signedIn: false } | { signedIn: true; name: string; initial: string; avatarSrc: string | null }

/** What /api/viewer returns. Only what the header needs: no DID unless the handle is missing. The avatar URL holds the DID, which is already public. */
export function viewerPayload(v: { did: string; handle: string | null } | null, deliveryBase?: string | null): ViewerPayload {
  return v ? { signedIn: true, name: displayName(v), initial: avatarInitial(v), avatarSrc: avatarSrcFor(v.did, deliveryBase) } : { signedIn: false }
}
