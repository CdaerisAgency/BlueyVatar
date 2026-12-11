import type pg from 'pg'
import { MAX_REASON, type Result } from './moderation'
import { recordAction, type AuditMeta } from '../audit-log'
import { inTx } from '../tx'
import type { Purge } from '../cache-purge'

/**
 * Decides an open appeal. The decision is written to the audit log in the same transaction. Overturning also reverses the
 * original action: a takedown unblocks the images it blocked, a suspension is lifted. Someone other than the original
 * reviewer must decide.
 */
export async function decideAppeal(
  pool: pg.Pool, purge: Purge, actor: string, appealId: number, outcome: 'upheld' | 'overturned', note: string, meta: AuditMeta = {}, afterDecision?: (c: pg.PoolClient) => Promise<void>,
): Promise<Result<{ did: string; appealId: number; outcome: 'upheld' | 'overturned' }>> {
  const done = await inTx<{ error: string } | { did: string; cids: string[] }>(pool, async (c, abort) => {
    const { rows } = await c.query<{ did: string; action: string; actor: string; target_cid: string | null; action_id: string; detail: unknown }>(
      `SELECT p.did, p.action_id, a.action, a.actor, a.target_cid, a.detail FROM appeals p JOIN admin_actions a ON a.id = p.action_id
        WHERE p.id = $1 AND p.status = 'open' FOR UPDATE OF p`,
      [appealId],
    )
    const ap = rows[0]
    if (!ap) return { error: 'Appeal is not open.' }
    if (ap.actor === actor) return { error: 'A different admin than the one who took the action must decide this appeal.' }
    await c.query("UPDATE appeals SET status = $2, decided_by = $3, decision_note = $4, decided_at = now() WHERE id = $1", [appealId, outcome, actor, note])
    const reason = `appeal #${appealId}: ${note}`.slice(0, MAX_REASON + 20)
    await recordAction(c, actor, outcome === 'upheld' ? 'appeal_upheld' : 'appeal_overturned', { did: ap.did, reason, ...meta })
    let cids: string[] = []
    if (outcome === 'overturned') {
      if (ap.action === 'suspend') {
        const lifted = await c.query('UPDATE account_suspensions SET lifted_at = now(), lifted_by = $2 WHERE did = $1 AND lifted_at IS NULL', [ap.did, actor])
        if (lifted.rowCount) await recordAction(c, actor, 'unsuspend', { did: ap.did, reason, ...meta })
        // A suspension covers the whole account, so lifting it unblocks every suspension block on the account.
        const r = await c.query<{ cid: string }>("UPDATE blocked_images SET unblocked_at = now() WHERE did = $1 AND kind = 'suspension' AND unblocked_at IS NULL RETURNING cid", [ap.did])
        cids = r.rows.map((x) => x.cid)
      } else if (ap.action === 'rating_change' && ap.target_cid) {
        const o = await c.query<{ cid: string; prior_rating: string }>('UPDATE rating_overrides SET lifted_at = now() WHERE did = $1 AND cid = $2 AND lifted_at IS NULL RETURNING cid, prior_rating', [ap.did, ap.target_cid])
        for (const x of o.rows) await c.query('UPDATE images SET rating = $3 WHERE did = $1 AND cid = $2', [ap.did, x.cid, x.prior_rating])
        cids = o.rows.map((x) => x.cid)
      } else if (ap.action === 'block_image' && ap.target_cid) {
        const r = await c.query<{ cid: string }>("UPDATE blocked_images SET unblocked_at = now() WHERE did = $1 AND cid = $2 AND kind = 'takedown' AND unblocked_at IS NULL RETURNING cid", [ap.did, ap.target_cid])
        cids = r.rows.map((x) => x.cid)
      } else if (ap.action === 'takedown') {
        // A takedown records the images it blocked. Unblock exactly those, even if a later action re-stamped their blocks.
        // An action written without its list (the ops CLI) falls back to the account's takedown blocks.
        const listed = takedownCids(ap.detail)
        const r = listed
          ? await c.query<{ cid: string }>("UPDATE blocked_images SET unblocked_at = now() WHERE did = $1 AND kind = 'takedown' AND unblocked_at IS NULL AND cid = ANY($2::text[]) RETURNING cid", [ap.did, listed])
          : await c.query<{ cid: string }>("UPDATE blocked_images SET unblocked_at = now() WHERE did = $1 AND kind = 'takedown' AND unblocked_at IS NULL RETURNING cid", [ap.did])
        // Lifting nothing would report success while the images stay blocked. Abort rolls the decision back.
        if (r.rowCount === 0 && listed?.length !== 0) return abort({ error: 'Nothing is blocked by this takedown any more, so the appeal was not decided.' })
        cids = r.rows.map((x) => x.cid)
      }
    }
    await afterDecision?.(c)
    return { did: ap.did, cids }
  })
  if ('error' in done) return { ok: false, error: done.error }
  return { ok: true, purged: done.cids.length === 0 || (await purge(done.did, done.cids)), did: done.did, appealId, outcome }
}

/** The images a takedown recorded in its audit detail (see the case writer). Null when the action recorded no list. */
function takedownCids(detail: unknown): string[] | null {
  const cids = (detail as { cids?: unknown } | null)?.cids
  return Array.isArray(cids) && cids.every((x): x is string => typeof x === 'string') ? cids : null
}
