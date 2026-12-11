import { BLUESKY_PROFILE_ADAPTER, LabelView, getPath, selfLabelValues, type SubjectLabel } from '@blueyvatar/core'
import type { IndexStore } from './store.js'

const IMAGE_COLLECTION = 'com.blueyvatar.image'
export const imageUri = (did: string, rkey: string): string => `at://${did}/${IMAGE_COLLECTION}/${rkey}`
export const BSKY_PROFILE_COLLECTION = 'app.bsky.actor.profile'
const NO_UNAUTHENTICATED_LABEL = '!no-unauthenticated'

/**
 * True when atproto labels remove this blob: a removal label (!takedown, !suspend, !hide) on the account, on an
 * image record that holds the blob, or on the Bluesky profile record. Issue #207.
 */
export async function labelBlocksBlob(index: IndexStore, did: string, cid: string, subjectLabels?: SubjectLabel[]): Promise<boolean> {
  const labels = subjectLabels ?? (await index.labelsFor(did))
  if (labels.length === 0) return false
  const images = [...(await index.serviceImages(did)), ...(await index.galleryImages(did))].filter((i) => i.cid === cid)
  const uris = [...images.map((i) => imageUri(did, i.rkey)), `at://${did}/${BSKY_PROFILE_COLLECTION}/self`]
  return new LabelView(did, labels).anyRecordRemoved(uris)
}

/** True when the Bluesky profile record carries the !no-unauthenticated self-label, which hides the whole account. */
export function selfLabelHidesAccount(record: Record<string, unknown> | null): boolean {
  return selfLabelValues(getPath(record, BLUESKY_PROFILE_ADAPTER.labelsPath)).includes(NO_UNAUTHENTICATED_LABEL)
}
