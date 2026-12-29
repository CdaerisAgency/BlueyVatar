import { graceEndsAt, isPaidTier, type PaidTier, type SubscriptionStatus } from '@blueyvatar/core/billing'
import { PRICING } from '../../pricing'

export const DAY_MS = 24 * 60 * 60 * 1000
export const SUBSCRIPTION_STATUSES = ['incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'] as const satisfies readonly SubscriptionStatus[]
export const PAGE_SIZE = 50
export const EVENT_LIMIT = 100
export const ENDING_SOON_DAYS = 30
/** A period that ended this long ago with no later Stripe update reads as possibly stale. A day allows for webhook delay. */
export const STALE_AFTER_MS = DAY_MS

/**
 * The event types the webhook handles (`HANDLED_EVENTS` in apps/web/lib/billing/webhook.ts). Only these reach
 * `stripe_events`. The list is copied here because that constant is not exported. Keep the two in step.
 */
export const WEBHOOK_EVENT_TYPES = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'subscription_schedule.updated',
  'subscription_schedule.completed',
] as const

export const SUBSCRIPTION_ID_RE = /^sub_[A-Za-z0-9]{1,200}$/
const EVENT_TYPE_RE = /^[a-z_]+(?:\.[a-z_]+){1,3}$/

export const TIER_LABEL: Record<PaidTier, string> = { plus: 'Plus', business: 'Business' }
export const STATUS_LABEL: Record<SubscriptionStatus, string> = {
  incomplete: 'Incomplete',
  incomplete_expired: 'Incomplete, expired',
  trialing: 'Trialing',
  active: 'Active',
  past_due: 'Past due',
  canceled: 'Canceled',
  unpaid: 'Unpaid',
  paused: 'Paused',
}

/** Position of the last row on a page. Rows sort by last_event_at, then id, both descending. */
export interface SubscriptionCursor {
  lastEventAt: Date
  id: string
}

export interface SubscriptionFilters {
  status: SubscriptionStatus | null
  tier: PaidTier | null
  pastDue: boolean
  cancelAtPeriodEnd: boolean
  endingSoon: boolean
  includeDeleted: boolean
  after: SubscriptionCursor | null
}

export type SearchParams = Record<string, string | string[] | undefined>

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)

/** Reads list filters from the URL. Anything outside the allowlists is dropped, so no value reaches SQL unchecked. */
export function parseFilters(sp: SearchParams): SubscriptionFilters {
  const status = first(sp.status)
  const tier = first(sp.tier)
  const flag = (key: string) => first(sp[key]) === 'yes'
  return {
    status: (SUBSCRIPTION_STATUSES as readonly string[]).includes(status ?? '') ? (status as SubscriptionStatus) : null,
    tier: isPaidTier(tier) ? tier : null,
    pastDue: flag('pastDue'),
    cancelAtPeriodEnd: flag('cancelAtPeriodEnd'),
    endingSoon: flag('endingSoon'),
    includeDeleted: flag('includeDeleted'),
    after: decodeCursor(first(sp.after)),
  }
}

export function encodeCursor(c: SubscriptionCursor): string {
  return Buffer.from(`${c.lastEventAt.toISOString()}|${c.id}`).toString('base64url')
}

/** Returns null for a missing or malformed cursor, which shows the first page. */
export function decodeCursor(raw: string | undefined): SubscriptionCursor | null {
  if (!raw) return null
  const text = Buffer.from(raw, 'base64url').toString('utf8')
  const sep = text.indexOf('|')
  if (sep < 0) return null
  const lastEventAt = new Date(text.slice(0, sep))
  const id = text.slice(sep + 1)
  if (Number.isNaN(lastEventAt.getTime()) || !SUBSCRIPTION_ID_RE.test(id)) return null
  return { lastEventAt, id }
}

/** The query string for a list link, the inverse of parseFilters. */
export function filtersToQuery(f: Omit<SubscriptionFilters, 'after'>, after: SubscriptionCursor | null = null): string {
  const p = new URLSearchParams()
  if (f.status) p.set('status', f.status)
  if (f.tier) p.set('tier', f.tier)
  if (f.pastDue) p.set('pastDue', 'yes')
  if (f.cancelAtPeriodEnd) p.set('cancelAtPeriodEnd', 'yes')
  if (f.endingSoon) p.set('endingSoon', 'yes')
  if (f.includeDeleted) p.set('includeDeleted', 'yes')
  if (after) p.set('after', encodeCursor(after))
  return p.toString()
}

/** A webhook type filter. The shape check bounds the value. The query binds it as a parameter. */
export function parseEventType(raw: string | undefined): string | null {
  return raw && EVENT_TYPE_RE.test(raw) ? raw : null
}

/** Whole days left in the past-due grace period, floored at 0. Null when the subscription is not past due. */
export function graceDaysLeft(pastDueSince: Date | null, now: Date): number | null {
  if (!pastDueSince) return null
  return Math.max(0, Math.ceil((graceEndsAt(pastDueSince).getTime() - now.getTime()) / DAY_MS))
}

/** True when an active or trialing period ended more than STALE_AFTER_MS ago and no later update arrived. */
export function isStaleSync(row: { status: SubscriptionStatus; currentPeriodEnd: Date | null }, now: Date): boolean {
  return (row.status === 'active' || row.status === 'trialing') && row.currentPeriodEnd !== null && row.currentPeriodEnd.getTime() + STALE_AFTER_MS < now.getTime()
}

/** Stripe dashboard link for a subscription. The path does not say whether the dashboard is in test or live mode (Unknown). */
export function stripeDashboardUrl(subscriptionId: string): string | null {
  return SUBSCRIPTION_ID_RE.test(subscriptionId) ? `https://dashboard.stripe.com/subscriptions/${subscriptionId}` : null
}

/** "cus_...1234": the Stripe prefix and the last four characters. */
export function maskCustomerId(id: string | null): string {
  if (!id) return 'Unknown'
  const prefix = id.split('_')[0]
  return `${prefix}_...${id.slice(-4)}`
}

/** Monthly recurring revenue in dollars from active subscriptions, priced at the list prices in code (apps/web/lib/pricing.ts). Not read from Stripe. */
export function approximateMrr(activeByTier: readonly { tier: string; count: number }[]): number {
  let total = 0
  for (const { tier, count } of activeByTier) {
    const price = PRICING.find((p) => p.id === tier)
    if (price && price.per === 'mo') total += price.amount * count
  }
  return total
}

/** One row of the grouped summary query: counts for one tier and status. */
export interface SummaryGroup {
  tier: string
  status: string
  n: number
  cancelling: number
  endingSoon: number
}

export interface SubscriptionSummary {
  byStatus: Record<SubscriptionStatus, number>
  pastDue: number
  cancelling: number
  endingSoon: number
  mrr: number
}

export function summarize(groups: readonly SummaryGroup[]): SubscriptionSummary {
  const byStatus = Object.fromEntries(SUBSCRIPTION_STATUSES.map((s) => [s, 0])) as Record<SubscriptionStatus, number>
  let pastDue = 0
  let cancelling = 0
  let endingSoon = 0
  for (const g of groups) {
    if (g.status in byStatus) byStatus[g.status as SubscriptionStatus] += g.n
    if (g.status === 'past_due') pastDue += g.n
    cancelling += g.cancelling
    endingSoon += g.endingSoon
  }
  const activeByTier = groups.filter((g) => g.status === 'active').map((g) => ({ tier: g.tier, count: g.n }))
  return { byStatus, pastDue, cancelling, endingSoon, mrr: approximateMrr(activeByTier) }
}
