'use server'

import { makeBack } from '../../../lib/action-run'
import { SETTING_DEFS, type SettingKey } from '@blueyvatar/core/settings'
import { requireAdmin } from '../../../lib/admin/guard'
import { ASSET_MAX_BYTES, putOverLimitAsset, removeOverLimitAsset, resetSetting, saveSettings } from '../../../lib/admin/site-settings'
import { ADMIN_SETTINGS_COPY as COPY } from '../../../lib/copy/admin'
import { formChanges, friendlyErrors, submittedValues, type SaveState } from '../../../lib/admin/settings-form'
import { limited } from '../../../lib/rate-guard'

const PATH = '/admin/settings'
const to = makeBack<'msg'>(PATH)

/** Saves every number and the four access boxes in one go. If any value is invalid nothing is saved; the fields are marked and keep what was typed. */
export async function saveSettingsAction(_prev: SaveState, form: FormData): Promise<SaveState> {
  const a = await requireAdmin()
  const wait = await limited(['adminAction.account', 'adminAction.ip'], a.actor)
  if (wait) return to('msg', wait)
  const out = await saveSettings(a.pool, a.actor, formChanges(form))
  if (!out.ok) return { errors: friendlyErrors(out.errors), values: submittedValues(form) }
  return to('msg', COPY.msg.saved(out.changed.length))
}

/** Deletes the stored value of one setting so the built-in default applies again. */
export async function resetSettingAction(form: FormData): Promise<void> {
  const a = await requireAdmin()
  const wait = await limited(['adminAction.account', 'adminAction.ip'], a.actor)
  if (wait) return to('msg', wait)
  const key = String(form.get('key') ?? '')
  if (!SETTING_DEFS.some((d) => d.key === key)) return to('msg', COPY.msg.unknownSetting)
  await resetSetting(a.pool, a.actor, key as SettingKey)
  return to('msg', COPY.msg.reset)
}

export async function uploadOverLimitAction(form: FormData): Promise<void> {
  const a = await requireAdmin()
  const wait = await limited(['adminAction.account', 'adminAction.ip'], a.actor)
  if (wait) return to('msg', wait)
  const file = form.get('image')
  if (!(file instanceof File) || file.size === 0) return to('msg', COPY.msg.noFile)
  if (file.size > ASSET_MAX_BYTES) return to('msg', 'The image must be 2 MB or smaller.')
  const out = await putOverLimitAsset(a.pool, a.actor, Buffer.from(await file.arrayBuffer()))
  if (!out.ok) return to('msg', out.error)
  return to('msg', COPY.msg.uploaded)
}

export async function removeOverLimitAction(): Promise<void> {
  const a = await requireAdmin()
  const wait = await limited(['adminAction.account', 'adminAction.ip'], a.actor)
  if (wait) return to('msg', wait)
  await removeOverLimitAsset(a.pool, a.actor)
  return to('msg', COPY.msg.removed)
}
