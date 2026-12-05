'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { repoHandle } from '../../../lib/claims-repo'
import { currentDid } from '../../../lib/auth'
import { HEADER_PLUS_MESSAGE, buildHeaderRecord, headerAltCheck, isPlus } from '../../../lib/header'
import { isHeaderFocus, prepareHeader } from '../../../lib/header-image'
import { RepoError, getProfile, putProfile, repoSession, uploadBlob, type ProfileRecord } from '../../../lib/repo'
import { limited } from '../../../lib/rate-guard'
import { checkUploadForm } from '../../../lib/upload-caps'
import { screenUpload } from '../../../lib/upload-screen'
import { validateNewImage } from '../../../lib/records'
import { reportError } from '../../../lib/obs'

const back = (key: 'headerError' | 'headerDone', value: string): never => redirect(`/account/profile?${key}=${encodeURIComponent(value)}#header`)

async function signedIn(): Promise<string> {
  const did = await currentDid()
  return did ?? redirect('/login')
}

function fail(err: unknown): never {
  reportError('header image action failed', err)
  return back('headerError', err instanceof RepoError ? err.message : 'Something went wrong. Try again.')
}

/** Drop the cached public page so the change shows right away. */
async function refreshPage(did: string): Promise<void> {
  const handle = await repoHandle(await repoSession(did)).catch(() => null)
  if (handle) revalidatePath(`/p/${handle}`)
}

export async function uploadHeaderImage(form: FormData): Promise<void> {
  const did = await signedIn()
  if (!(await isPlus(did))) return back('headerError', HEADER_PLUS_MESSAGE)
  const wait = await limited(['upload.did', 'upload.ip'], did)
  if (wait) return back('headerError', wait)
  const alt = headerAltCheck(String(form.get('alt') ?? ''))
  if (!alt.ok) return back('headerError', alt.error)
  const rating = validateNewImage({ alt: alt.value, rating: String(form.get('rating') ?? ''), rLabel: String(form.get('rLabel') ?? ''), isDefault: false })
  if (!rating.ok) return back('headerError', rating.error)
  const picked = checkUploadForm(form)
  if (!picked.ok) return back('headerError', picked.error)
  const focus = form.get('focus')
  const prepared = await prepareHeader(new Uint8Array(await picked.value.arrayBuffer()), isHeaderFocus(focus) ? focus : 'center')
  if (!prepared.ok) return back('headerError', prepared.error)
  const screened = await screenUpload(did, prepared.value.bytes, prepared.value.mime) // after processing, before the PDS write
  if (!screened.ok) return back('headerError', screened.error)
  try {
    const session = await repoSession(did)
    const blob = await uploadBlob(session, prepared.value.bytes, prepared.value.mime)
    const existing = await getProfile(session)
    const record: ProfileRecord = { ...(existing?.value ?? { createdAt: new Date().toISOString() }) }
    record.headerImage = buildHeaderRecord({ blob, alt: alt.value, labels: rating.value.labels, textColor: prepared.value.textColor })
    await putProfile(session, record, existing?.cid)
    await refreshPage(did)
  } catch (err) {
    return fail(err)
  }
  return back(
    'headerDone',
    prepared.value.textColor
      ? 'Header image saved. Your name shows over it.'
      : 'Header image saved. The image is too busy or too mid-toned for readable text over it, so your name shows below it.',
  )
}

export async function removeHeaderImage(): Promise<void> {
  const did = await signedIn()
  try {
    const session = await repoSession(did)
    const existing = await getProfile(session)
    if (existing?.value.headerImage) {
      const record: ProfileRecord = { ...existing.value }
      delete record.headerImage
      await putProfile(session, record, existing.cid)
    }
    await refreshPage(did)
  } catch (err) {
    return fail(err)
  }
  return back('headerDone', 'Header image removed. Copies others already hold cannot be recalled.')
}

