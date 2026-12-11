'use server'

import { signedInDid } from '../../lib/auth'
import { repoSession } from '../../lib/repo'
import { limited } from '../../lib/rate-guard'
import { prepareUpload } from '../../lib/server-resize'
import { checkUploadForm } from '../../lib/upload-caps'
import { screenUpload } from '../../lib/upload-screen'
import { GALLERY_PLUS_MESSAGE, addGalleryImage, deleteGalleryImage, isPlus, moveGalleryImage, validateGalleryFields } from '../../lib/gallery'
import { failureTo, makeBack } from '../../lib/action-run'

const back = makeBack<'galleryError' | 'galleryDone'>('/account', '#gallery')

const fail = failureTo('gallery action failed', back, 'galleryError')

export async function uploadGalleryImage(form: FormData): Promise<void> {
  const did = await signedInDid()
  if (!(await isPlus(did))) return back('galleryError', GALLERY_PLUS_MESSAGE)
  const wait = await limited(['upload.did', 'upload.ip'], did)
  if (wait) return back('galleryError', wait)
  const picked = checkUploadForm(form)
  if (!picked.ok) return back('galleryError', picked.error)
  const file = picked.value
  const bytes = new Uint8Array(await file.arrayBuffer())
  const img = await prepareUpload(bytes) // downscales above 4096 px; rejects only above the byte cap
  if (!img.ok) return back('galleryError', img.error)
  const screened = await screenUpload(did, img.value.bytes, img.value.mime) // after downscaling, before the PDS write
  if (!screened.ok) return back('galleryError', screened.error)
  const input = {
    alt: String(form.get('alt') ?? ''),
    caption: String(form.get('caption') ?? ''),
    rating: String(form.get('rating') ?? ''),
    rLabel: String(form.get('rLabel') ?? ''),
    cropX: String(form.get('cropX') ?? ''),
    cropY: String(form.get('cropY') ?? ''),
    cropSize: String(form.get('cropSize') ?? ''),
  }
  const fields = validateGalleryFields(input)
  if (!fields.ok) return back('galleryError', fields.error)
  try {
    await addGalleryImage(await repoSession(did), img.value.bytes, img.value.mime, input)
  } catch (err) {
    return fail(err)
  }
  return back('galleryDone', 'Gallery image added.')
}

export async function removeGalleryImage(form: FormData): Promise<void> {
  const did = await signedInDid()
  try {
    await deleteGalleryImage(await repoSession(did), String(form.get('rkey') ?? ''))
  } catch (err) {
    return fail(err)
  }
  return back('galleryDone', 'Gallery image deleted. Copies others already hold cannot be recalled.')
}

export async function moveGallery(form: FormData): Promise<void> {
  const did = await signedInDid()
  const direction = form.get('direction') === 'up' ? 'up' : 'down'
  try {
    await moveGalleryImage(await repoSession(did), String(form.get('rkey') ?? ''), direction)
  } catch (err) {
    return fail(err)
  }
  return back('galleryDone', 'Gallery order updated.')
}
