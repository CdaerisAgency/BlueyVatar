import type pg from 'pg'

export type Q = Pick<pg.Pool, 'query'>

export type AdminAction =
  | 'block_image' | 'unblock_image' | 'takedown' | 'suspend' | 'unsuspend' | 'dismiss_report' | 'appeal_upheld' | 'appeal_overturned'
  | 'acknowledge' | 'rating_change' | 'warn' | 'escalate' | 'reverse' | 'comment' | 'tag' | 'reveal_image' | 'divert' | 'notice_sent'
  | 'effect_offer_create' | 'effect_offer_change' | 'effect_offer_end' | 'settings_change' | 'asset_change'
  | 'admin_invite' | 'admin_invite_accept' | 'admin_invite_revoke' | 'admin_role_change' | 'admin_child_safety_change'
  | 'admin_authenticator_reset' | 'admin_password_change' | 'admin_password_reset' | 'admin_recovery_regenerate' | 'admin_remove' | 'admin_emergency'
  | 'admin_sign_out_all'

/** Extra audit fields from the review portal (migration 0031): the case, the policy cited, values behind the action, and a notice record. */
export type AuditMeta = { caseId?: number | null; policy?: string | null; detail?: Record<string, unknown> | null; noticeTemplate?: string | null; noticeResult?: string | null }

export async function recordAction(
  q: Q, actor: string, action: AdminAction, t: { did?: string | null; cid?: string | null; reportId?: number | null; reason?: string | null } & AuditMeta,
): Promise<number> {
  const { rows } = await q.query<{ id: number }>(
    `INSERT INTO admin_actions (actor, action, target_did, target_cid, report_id, reason, case_id, policy, detail, notice_template, notice_result)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id::int AS id`,
    [actor, action, t.did ?? null, t.cid ?? null, t.reportId ?? null, t.reason ?? null, t.caseId ?? null, t.policy ?? null,
      t.detail ? JSON.stringify(t.detail) : null, t.noticeTemplate ?? null, t.noticeResult ?? null],
  )
  return rows[0]!.id
}
