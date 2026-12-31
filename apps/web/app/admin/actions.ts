'use server'

import { redirect } from 'next/navigation'
import { appealOutcomeNotice, emailSender } from '@blueyvatar/core/verification'
import { canViewChildSafety } from '@blueyvatar/core/moderation'
import { adminToken, clearAdminCookie, requireAdmin } from '../../lib/admin/guard'
import { activeById } from '../../lib/admin/accounts'
import { CODE_MISMATCH, authenticatorSecret, checkSecondFactor } from '../../lib/admin/second-factor'
import { countSignInFailure, safeBack, signInLocked, to } from '../../lib/admin/form-helpers'
import { DID_RE } from '../../lib/admin/moderation'
import { CASE_ACTIONS, performCaseAction, recordNotice, type CaseAction } from '../../lib/admin/case-actions'
import { nextCase, releaseCase, skipCase } from '../../lib/admin/review-locks'
import { getCase, isQueue, openManualCase } from '../../lib/admin/review-queue'
import { logReveal, saveWellness } from '../../lib/admin/wellness'
import { markSteppedUp, revokeAdminSession } from '../../lib/admin/session'
import { PUBLIC_URL } from '../../lib/oauth'
import { getNotifier } from '../../lib/notify'
import { notifyReporters } from '../../lib/admin/followup'
import { purgeImagePrefixes } from '../../lib/cache-purge'
import { limited } from '../../lib/rate-guard'

/** Asks for a current code before a sensitive change. Wrong codes count toward the same lockouts as sign-in. */
export async function stepUpAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireAdmin()
  const back = safeBack(form.get('back'))
  const wait = await signInLocked(admin.email)
  if (wait) return to(back, 'msg', wait)
  const record = await activeById(pool, admin.id)
  const ok = await checkSecondFactor(pool, admin.id, authenticatorSecret(record?.totpSecretEnc ?? null), String(form.get('code') ?? ''))
  if (!ok) {
    await countSignInFailure(admin.email)
    return to(back, 'msg', CODE_MISMATCH)
  }
  await markSteppedUp(pool, await adminToken())
  return to(back, 'msg', 'Confirmed. Sensitive changes are open for the next 5 minutes.')
}

export async function adminLogout(): Promise<void> {
  const { pool } = await requireAdmin()
  await revokeAdminSession(pool, await adminToken())
  await clearAdminCookie()
  return redirect('/')
}

const casePath = (id: number) => `/admin/cases/${id}`

/** Runs a reviewer action from the case page, then does what must happen after the commit: cache purge, owner notice, reporter notices. */
export async function caseAction(form: FormData): Promise<void> {
  const a = await requireAdmin()
  const id = Number(form.get('case'))
  const action = String(form.get('action') ?? '') as CaseAction
  if (!Number.isSafeInteger(id) || !CASE_ACTIONS.includes(action)) return to('/admin', 'msg', 'Unknown action.')
  const back = casePath(id)
  const wait = await limited(['adminAction.account', 'adminAction.ip'], a.actor)
  if (wait) return to(back, 'msg', wait)
  const text = (k: string) => String(form.get(k) ?? '')
  const out = await performCaseAction(a.pool, a.admin, {
    caseId: id, action, reason: form.get('reason'), policy: form.get('policy'), scope: text('scope'), cid: text('cid') || undefined,
    rating: text('rating'), tag: text('tag'), what: text('what'), facts: text('facts'), explanation: text('explanation'), childSafety: form.get('childSafety') === 'on',
  }, { publicUrl: PUBLIC_URL }, purgeImagePrefixes)
  if (!out.ok) return to(back, 'msg', out.error)
  let msg = out.message
  if (out.purge && !(await purgeImagePrefixes(out.purge.did, out.purge.cids))) msg += ' Cache purge did not run: purge /img/ for this account in Cloudflare.'
  if (out.notice) {
    const result = await getNotifier().send(out.notice.did, 'security', out.notice.notice)
    await recordNotice(a.pool, a.actor, id, out.notice.did, out.notice.template, result)
    if (result !== 'sent') msg += ' The owner was not emailed (no address on file or send failed).'
  }
  if (out.appeal) {
    const sent = await getNotifier().send(out.appeal.did, 'security', appealOutcomeNotice({ did: out.appeal.did, appealId: out.appeal.appealId, outcome: out.appeal.outcome, publicUrl: PUBLIC_URL }))
    if (sent !== 'sent') msg += ' The appellant was not emailed (no address on file or send failed).'
  }
  if (out.reportIds.length) await notifyReporters(a.pool, emailSender(), out.reportIds, out.reportOutcome, PUBLIC_URL)
  return to(back, 'msg', msg)
}

/** Opens the next case in a queue for this reviewer, locked to them. */
export async function nextCaseAction(form: FormData): Promise<void> {
  const { admin, pool } = await requireAdmin()
  const queue = form.get('queue')
  if (!isQueue(queue)) return to('/admin', 'msg', 'Unknown queue.')
  if (queue === 'child_safety' && !canViewChildSafety(admin)) return to('/admin', 'msg', 'That queue is restricted.')
  const id = await nextCase(pool, queue, admin)
  return id === null ? to(`/admin/queue/${queue}`, 'msg', 'No case is waiting for you in this queue.') : redirect(casePath(id))
}

/** Gives the case back and moves to the next one. The skipped case stays out of this reviewer's picks for a few hours. */
export async function skipCaseAction(form: FormData): Promise<void> {
  const { actor, admin, pool } = await requireAdmin()
  const id = Number(form.get('case'))
  const c = Number.isSafeInteger(id) ? await getCase(pool, id) : null
  if (!c || (c.child_safety && !canViewChildSafety(admin))) return to('/admin', 'msg', 'Case not found.') // same answer as a missing case, so restricted IDs cannot be probed
  await skipCase(pool, id, actor)
  const queue = c.child_safety ? 'child_safety' : c.status === 'escalated' ? 'escalated' : c.status === 'appeal' ? 'appeals' : 'unreviewed'
  const next = c.status === 'resolved' ? null : await nextCase(pool, queue, admin)
  return next === null ? to(`/admin/queue/${queue}`, 'msg', 'Skipped. No other case is waiting for you.') : redirect(casePath(next))
}

export async function releaseCaseAction(form: FormData): Promise<void> {
  const { actor, pool } = await requireAdmin()
  const id = Number(form.get('case'))
  if (Number.isSafeInteger(id)) await releaseCase(pool, id, actor)
  return redirect('/admin')
}

/** Called when the reviewer clicks Reveal. The click is logged before the image is shown. */
export async function revealAction(caseId: number, cid: string): Promise<boolean> {
  const { actor, pool } = await requireAdmin()
  if (!Number.isSafeInteger(caseId) || !/^[A-Za-z0-9]{10,200}$/.test(cid)) return false
  return logReveal(pool, actor, caseId, cid)
}

export async function saveWellnessAction(form: FormData): Promise<void> {
  const { actor, pool } = await requireAdmin()
  await saveWellness(pool, actor, { blurPx: form.get('blur'), grayscale: form.get('grayscale') })
  const back = String(form.get('back') ?? '')
  return to(/^\/admin(\/|$)/.test(back) ? back : '/admin', 'msg', 'Saved. Every image you review now starts with this blur and grayscale.')
}

/** Opens (or finds) the case for an account, from the account page. */
export async function openCaseAction(form: FormData): Promise<void> {
  const { pool } = await requireAdmin()
  const did = String(form.get('did') ?? '')
  if (!DID_RE.test(did)) return to('/admin', 'msg', 'Unknown account.')
  return redirect(casePath(await openManualCase(pool, did)))
}
