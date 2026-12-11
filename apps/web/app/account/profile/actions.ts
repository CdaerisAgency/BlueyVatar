'use server'

import { revalidatePath } from 'next/cache'
import { repoHandle } from '../../../lib/claims-repo'
import { currentDid } from '../../../lib/auth'
import { RepoError, getProfile, putProfile, repoSession, type ProfileRecord } from '../../../lib/repo'
import { reportError } from '../../../lib/obs'
import { limited } from '../../../lib/rate-guard'
import { profileColors } from '@blueyvatar/core'
import { PROFILE_FIELDS, PROFILE_LIST_FIELDS, runProfileSave, type ProfileFormState } from '../../../lib/profile-form'

/** Returns the result to the form instead of redirecting, so typed values stay in place. */
export async function saveProfile(_prev: ProfileFormState, form: FormData): Promise<ProfileFormState> {
  const did = await currentDid()
  return runProfileSave(did, form, {
    limited: (d) => limited(['profileSave.did'], d),
    save: async (d, fields) => {
      const session = await repoSession(d)
      const existing = await getProfile(session)
      // Replace the editable fields, keep everything else (defaultImage, createdAt, future fields).
      const kept: ProfileRecord = { ...(existing?.value ?? { createdAt: new Date().toISOString() }) }
      for (const k of [...PROFILE_FIELDS, ...PROFILE_LIST_FIELDS, 'hiddenSections', 'contact']) delete kept[k as keyof ProfileRecord]
      await putProfile(session, { ...kept, ...fields }, existing?.cid)
      // Drop the cached public page so a hidden or restored section changes right away.
      // No handle means no public page to refresh.
      const handle = await repoHandle(session).catch(() => null)
      if (handle) revalidatePath(`/p/${handle}`)
    },
    report: (err) => reportError('profile save failed', err),
    messageFor: (err) => (err instanceof RepoError ? err.message : 'Something went wrong. Try again.'),
    lowContrast: (c) => !profileColors(c),
  })
}
