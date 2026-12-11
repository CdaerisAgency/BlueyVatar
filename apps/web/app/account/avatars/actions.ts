'use server'

import { redirect, unstable_rethrow } from 'next/navigation'
import { currentDid } from '../../../lib/auth'
import { RepoError, deleteImage, listImages, repoSession, saveNewImage, setDefaultImage } from '../../../lib/repo'
import { limited } from '../../../lib/rate-guard'
import { validateNewImage } from '../../../lib/records'
import { prepareUpload } from '../../../lib/server-resize'
import { reportError } from '../../../lib/obs'
import { checkUploadForm } from '../../../lib/upload-caps'
import { screenUpload } from '../../../lib/upload-screen'
import { pushAfterDefaultChange } from '../../../lib/push-server'
import { stripImage } from '../../../lib/schedule/flow'
import { getScheduleStore } from '../../../lib/schedule/store'

const back = (key: 'error' | 'done', value: string): never => redirect(`/account/avatars?${key}=${encodeURIComponent(value)}`)

async function signedIn(): Promise<string> {
  const did = await currentDid()
  return did ?? redirect('/login')
}

function fail(err: unknown): never {
  reportError('avatar action failed', err)
  return back('error', err instanceof RepoError ? err.message : 'Something went wrong. Try again.')
}

export async function uploadImage(form: FormData): Promise<void> {
  const did = await signedIn()
  const wait = await limited(['upload.did', 'upload.ip'], did)
  if (wait) return back('error', wait)
  // Count and size are checked here whatever the browser resized; prepareUpload checks the type and dimensions and downscales.
  const picked = checkUploadForm(form)
  if (!picked.ok) return back('error', picked.error)
  const file = picked.value
  const bytes = new Uint8Array(await file.arrayBuffer())
  const img = await prepareUpload(bytes) // downscales above 4096 px; rejects only above the byte cap
  if (!img.ok) return back('error', img.error)
  const screened = await screenUpload(did, img.value.bytes, img.value.mime) // after downscaling, before the PDS write
  if (!screened.ok) return back('error', screened.error)
  const fields = validateNewImage({
    alt: String(form.get('alt') ?? ''),
    rating: String(form.get('rating') ?? ''),
    rLabel: String(form.get('rLabel') ?? ''),
    isDefault: form.get('isDefault') === 'on',
    cropX: String(form.get('cropX') ?? ''),
    cropY: String(form.get('cropY') ?? ''),
    cropSize: String(form.get('cropSize') ?? ''),
  })
  if (!fields.ok) return back('error', fields.error)

  try {
    await saveNewImage(await repoSession(did), img.value.bytes, img.value.mime, fields.value)
  } catch (err) {
    unstable_rethrow(err) // a redirect inside the try block must pass through
    return fail(err)
  }
  const note = fields.value.isDefault ? await pushAfterDefaultChange(did) : null
  return back('done', note ? `Image added. ${note}` : 'Image added.')
}

export async function makeDefault(form: FormData): Promise<void> {
  const did = await signedIn()
  try {
    const session = await repoSession(did)
    const target = (await listImages(session)).find((i) => i.rkey === String(form.get('rkey') ?? ''))
    if (!target) return back('error', 'That image no longer exists.')
    await setDefaultImage(session, target)
  } catch (err) {
    unstable_rethrow(err) // a redirect inside the try block must pass through
    return fail(err)
  }
  const note = await pushAfterDefaultChange(did)
  return back('done', note ? `Default image updated. ${note}` : 'Default image updated.')
}

export async function removeImage(form: FormData): Promise<void> {
  const did = await signedIn()
  const rkey = String(form.get('rkey') ?? '')
  if (!/^[A-Za-z0-9._~:-]{1,512}$/.test(rkey)) return back('error', 'Invalid image.')
  try {
    await deleteImage(await repoSession(did), rkey)
    // The avatar calendar keeps image choices in our database, so a deleted image leaves it too (issue #219).
    await stripImage(getScheduleStore(), did, rkey)
  } catch (err) {
    unstable_rethrow(err) // a redirect inside the try block must pass through
    return fail(err)
  }
  return back('done', 'Image deleted. Copies others already hold cannot be recalled.')
}
