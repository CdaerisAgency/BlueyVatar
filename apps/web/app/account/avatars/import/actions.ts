'use server'

import { currentDid } from '../../../../lib/auth'
import { makeBack } from '../../../../lib/action-run'
import { forgetImport, loadImport } from '../../../../lib/import-load'
import { RepoError, listImages, repoSession, saveNewImage } from '../../../../lib/repo'
import { prepareUpload } from '../../../../lib/server-resize'
import { canAddImage, limitMessage } from '../../../../lib/records'
import { runImport } from '../../../../lib/import-form'
import { type ImportState } from '../../../../lib/import-limits'
import { resolvePlan } from '../../../../lib/plan'
import { reportError } from '../../../../lib/obs'
import { limited } from '../../../../lib/rate-guard'
import { screenUpload } from '../../../../lib/upload-screen'
import { pushAfterDefaultChange } from '../../../../lib/push-server'
import { syncsAfterImport } from '../../../../lib/push-sync'

const back = makeBack<'done'>('/account/avatars')

/** Fetches the image again on the server, so the saved bytes are the source's current image rather than the preview copy. The browser never supplies image bytes or URLs. Failures return to the form so typed values stay. */
export async function confirmImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const source = String(form.get('source') ?? '')
  const r = await runImport(await currentDid(), form, {
    limited: (did) => limited(['import.did', 'import.ip'], did),
    run: async (did, fields) => {
      const session = await repoSession(did)
      const plan = await resolvePlan(did)
      if (!canAddImage((await listImages(session)).length, plan)) return { ok: false, error: limitMessage(plan) }
      const img = await loadImport(did, source, { fresh: true })
      const ready = await prepareUpload(img.bytes)
      if (!ready.ok) throw new RepoError(ready.error)
      const screened = await screenUpload(did, ready.value.bytes, ready.value.mime) // after downscaling, before the PDS write
      if (!screened.ok) throw new RepoError(screened.error)
      await saveNewImage(session, ready.value.bytes, ready.value.mime, fields)
      forgetImport(did, source)
      // An image imported from the Bluesky avatar is already what Bluesky shows, so nothing is written back.
      return { ok: true, note: syncsAfterImport(source, fields.isDefault) ? await pushAfterDefaultChange(did) : null }
    },
    report: (err) => reportError('import failed', err),
    messageFor: (err) => (err instanceof RepoError ? err.message : 'Something went wrong. Try again.'),
  })
  if (r.done) return back('done', r.done)
  return r
}
