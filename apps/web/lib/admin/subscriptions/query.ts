import type pg from 'pg'
import type { PaidTier, SubscriptionStatus } from '@blueyvatar/core/billing'
import { DAY_MS, ENDING_SOON_DAYS, EVENT_LIMIT, PAGE_SIZE, type SubscriptionCursor, type SubscriptionFilters, type SummaryGroup } from './format'

export interface SubscriptionListRow {
  stripe_subscription_id: string
  did: string
  handle: string | null
  stripe_customer_id: string
  tier: PaidTier
  status: SubscriptionStatus
  current_period_end: Date | null
  cancel_at_period_end: boolean
  past_due_since: Date | null
  last_event_at: Date
  deleted: boolean
}

export interface SubscriptionDetailRow extends SubscriptionListRow {
  price_id: string
  license_id: string
  license_tier: string | null
  license_status: string | null
  license_grace_ends_at: Date | null
  updated_at: Date
}

export interface EventRow {
  event_id: string
  type: string
  processed_at: Date
}

/**
 * The list query for one page. Every user value is bound as a parameter. `limit` is one more than the page size,
 * so the caller can tell whether a next page exists.
 */
export function subscriptionListQuery(f: SubscriptionFilters, now: Date, limit: number = PAGE_SIZE + 1): { text: string; values: unknown[] } {
  const values: unknown[] = []
  const param = (v: unknown) => {
    values.push(v)
    return `$${values.length}`
  }
  const where: string[] = []
  if (!f.includeDeleted) where.push('s.deleted_at IS NULL')
  if (f.status) where.push(`s.status = ${param(f.status)}`)
  if (f.tier) where.push(`s.tier = ${param(f.tier)}`)
  if (f.pastDue) where.push(`s.status = 'past_due'`)
  if (f.cancelAtPeriodEnd) where.push('s.cancel_at_period_end')
  if (f.endingSoon) {
    const soonEnd = new Date(now.getTime() + ENDING_SOON_DAYS * DAY_MS)
    where.push(`s.current_period_end > ${param(now)} AND s.current_period_end <= ${param(soonEnd)}`)
  }
  if (f.after) where.push(`(s.last_event_at, s.stripe_subscription_id) < (${param(f.after.lastEventAt)}::timestamptz, ${param(f.after.id)}::text)`)
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const text = `SELECT s.stripe_subscription_id, s.did, r.handle, s.stripe_customer_id, s.tier, s.status,
       s.current_period_end, s.cancel_at_period_end, s.past_due_since, s.last_event_at, s.deleted_at IS NOT NULL AS deleted
  FROM subscriptions s
  LEFT JOIN repos r ON r.did = s.did
  ${clause}
  ORDER BY s.last_event_at DESC, s.stripe_subscription_id DESC
  LIMIT ${param(limit)}`
  return { text, values }
}

/** One page of subscriptions, newest change first, and the cursor for the next page (null on the last page). */
export async function listSubscriptions(pool: pg.Pool, f: SubscriptionFilters, now: Date): Promise<{ rows: SubscriptionListRow[]; next: SubscriptionCursor | null }> {
  const { text, values } = subscriptionListQuery(f, now)
  const { rows: found } = await pool.query<SubscriptionListRow>(text, values)
  const rows = found.slice(0, PAGE_SIZE)
  const last = rows.at(-1)
  const next = found.length > PAGE_SIZE && last ? { lastEventAt: last.last_event_at, id: last.stripe_subscription_id } : null
  return { rows, next }
}

/** Counts per tier and status for the summary cards. Deleted accounts are left out. The result is one row per tier and status pair. */
export async function subscriptionSummaryGroups(pool: pg.Pool, now: Date): Promise<{ groups: SummaryGroup[]; lastEventAt: Date | null }> {
  const soonEnd = new Date(now.getTime() + ENDING_SOON_DAYS * DAY_MS)
  const { rows } = await pool.query<SummaryGroup & { lastEventAt: Date | null }>(
    `SELECT s.tier, s.status,
            count(*)::int AS n,
            count(*) FILTER (WHERE s.cancel_at_period_end)::int AS "cancelling",
            count(*) FILTER (WHERE s.current_period_end > $1 AND s.current_period_end <= $2)::int AS "endingSoon",
            max(s.last_event_at) AS "lastEventAt"
       FROM subscriptions s
      WHERE s.deleted_at IS NULL
      GROUP BY s.tier, s.status`,
    [now, soonEnd],
  )
  const lastEventAt = rows.reduce<Date | null>((latest, r) => (r.lastEventAt && (!latest || r.lastEventAt > latest) ? r.lastEventAt : latest), null)
  return { groups: rows.map(({ lastEventAt: _unused, ...g }) => g), lastEventAt }
}

/** One subscription by its Stripe id, or null. The license join gives the tier and grace state the webhook derived. */
export async function subscriptionDetail(pool: pg.Pool, subscriptionId: string): Promise<SubscriptionDetailRow | null> {
  const { rows } = await pool.query<SubscriptionDetailRow>(
    `SELECT s.stripe_subscription_id, s.did, r.handle, s.stripe_customer_id, s.price_id, s.license_id, s.tier, s.status,
            s.current_period_end, s.cancel_at_period_end, s.past_due_since, s.last_event_at, s.updated_at,
            s.deleted_at IS NOT NULL AS deleted,
            l.tier AS license_tier, l.status AS license_status, l.grace_ends_at AS license_grace_ends_at
       FROM subscriptions s
       LEFT JOIN repos r ON r.did = s.did
       LEFT JOIN licenses l ON l.license_id = s.license_id
      WHERE s.stripe_subscription_id = $1`,
    [subscriptionId],
  )
  return rows[0] ?? null
}

/** The event query. A null type returns every type. Both values are bound as parameters. */
export function eventsQuery(type: string | null, limit: number = EVENT_LIMIT): { text: string; values: unknown[] } {
  return {
    text: `SELECT event_id, type, processed_at
             FROM stripe_events
            WHERE ($1::text IS NULL OR type = $1)
            ORDER BY processed_at DESC, event_id DESC
            LIMIT $2`,
    values: [type, limit],
  }
}

/** The newest recorded webhook events. Only handled event types are recorded, and no payload is stored. */
export async function recentEvents(pool: pg.Pool, type: string | null): Promise<EventRow[]> {
  const { text, values } = eventsQuery(type)
  const { rows } = await pool.query<EventRow>(text, values)
  return rows
}
