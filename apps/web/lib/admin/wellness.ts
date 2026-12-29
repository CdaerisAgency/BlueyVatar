import { MAX_BLUR_PX, WELLNESS_DEFAULTS } from '@blueyvatar/core/moderation'
import type pg from 'pg'
import type { ReviewBlob } from './blob'
import { recordAction, type Q } from '../audit-log'
import { getCase } from './review-queue'

export type Wellness = { blurPx: number; grayscale: boolean }
export async function getWellness(q: Q, actor: string): Promise<Wellness> {
  const { rows } = await q.query<{ blur_px: number; grayscale: boolean }>('SELECT blur_px, grayscale FROM reviewer_prefs WHERE actor = $1', [actor])
  return rows[0] ? { blurPx: rows[0].blur_px, grayscale: rows[0].grayscale } : { ...WELLNESS_DEFAULTS }
}

export async function saveWellness(q: Q, actor: string, w: { blurPx: unknown; grayscale: unknown }): Promise<Wellness> {
  const blur = Math.min(MAX_BLUR_PX, Math.max(0, Math.round(Number(w.blurPx))))
  const out = { blurPx: Number.isFinite(blur) ? blur : WELLNESS_DEFAULTS.blurPx, grayscale: w.grayscale === true || w.grayscale === 'on' }
  await q.query(
    `INSERT INTO reviewer_prefs (actor, blur_px, grayscale) VALUES ($1, $2, $3)
     ON CONFLICT (actor) DO UPDATE SET blur_px = EXCLUDED.blur_px, grayscale = EXCLUDED.grayscale, updated_at = now()`,
    [actor, out.blurPx, out.grayscale],
  )
  return out
}

/** Writes a reveal to the audit log. Only the reviewer holding the case can reveal, and never in a child-safety case. */
export async function logReveal(pool: pg.Pool, actor: string, caseId: number, cid: string, now: Date = new Date()): Promise<boolean> {
  const c = await getCase(pool, caseId)
  if (!c || c.child_safety || c.locked_by !== actor || !c.locked_until || c.locked_until < now) return false
  await recordAction(pool, actor, 'reveal_image', { did: c.subject_did, cid, caseId, reason: 'Reviewer revealed the image' })
  return true
}

/**
 * The bytes of a case's image for the reviewer holding it. Refuses a CID the account does not have, then logs the reveal (which
 * checks the case and the lock) before any bytes are fetched, so every view is on the record.
 */
export async function revealImage(pool: pg.Pool, actor: string, caseId: number, cid: string, fetchBlob: (did: string, cid: string) => Promise<ReviewBlob | null>, now: Date = new Date()): Promise<ReviewBlob | null> {
  const c = await getCase(pool, caseId)
  if (!c) return null
  const known = c.subject_cid === cid || (await pool.query('SELECT 1 FROM images WHERE did = $1 AND cid = $2', [c.subject_did, cid])).rowCount
  if (!known) return null
  if (!(await logReveal(pool, actor, caseId, cid, now))) return null
  return fetchBlob(c.subject_did, cid)
}
