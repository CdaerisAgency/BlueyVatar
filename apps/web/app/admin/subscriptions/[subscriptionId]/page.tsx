import { notFound } from 'next/navigation'
import { requireAdmin } from '../../../../lib/admin/guard'
import { subscriptionDetail } from '../../../../lib/admin/subscriptions/query'
import {
  graceDaysLeft,
  isStaleSync,
  maskCustomerId,
  STATUS_LABEL,
  stripeDashboardUrl,
  SUBSCRIPTION_ID_RE,
  TIER_LABEL,
} from '../../../../lib/admin/subscriptions/format'
import { AdminPage, fmt } from '../../AdminBits'

export const metadata = { title: 'Subscription' }

export default async function SubscriptionDetailPage({ params }: { params: Promise<{ subscriptionId: string }> }) {
  const { admin, pool } = await requireAdmin()
  const { subscriptionId } = await params
  if (!SUBSCRIPTION_ID_RE.test(subscriptionId)) return notFound()
  const row = await subscriptionDetail(pool, subscriptionId)
  if (!row) return notFound()

  const now = new Date()
  const grace = graceDaysLeft(row.past_due_since, now)
  const stale = isStaleSync({ status: row.status, currentPeriodEnd: row.current_period_end }, now)
  const stripeUrl = stripeDashboardUrl(row.stripe_subscription_id)

  return (
    <AdminPage admin={admin} title="Subscription">
      <section aria-labelledby="facts-heading">
        <h2 id="facts-heading">Details</h2>
        <dl>
          <div><dt>Account</dt><dd>{row.handle ? `@${row.handle}` : 'Unknown handle'} <code>{row.did}</code>{row.deleted ? ' (account deleted)' : ''} <a href={`/admin/account?did=${encodeURIComponent(row.did)}`}>Account page</a></dd></div>
          <div><dt>Subscription ID</dt><dd><code>{row.stripe_subscription_id}</code></dd></div>
          <div><dt>Customer</dt><dd><code>{maskCustomerId(row.stripe_customer_id)}</code></dd></div>
          <div><dt>Price ID</dt><dd><code>{row.price_id}</code></dd></div>
          <div><dt>Tier</dt><dd>{TIER_LABEL[row.tier]}</dd></div>
          <div><dt>Status</dt><dd>{STATUS_LABEL[row.status]}{stale ? ' (possibly stale)' : ''}</dd></div>
          <div><dt>Current period ends</dt><dd>{fmt(row.current_period_end) || 'Unknown'}</dd></div>
          <div><dt>Cancels at period end</dt><dd>{row.cancel_at_period_end ? 'Yes' : 'No'}</dd></div>
          <div><dt>Past due since</dt><dd>{fmt(row.past_due_since) || 'Not past due'}</dd></div>
          <div><dt>Grace period left</dt><dd>{grace === null ? 'Not applicable' : grace === 0 ? 'Ended' : `${grace} days`}</dd></div>
          <div><dt>License</dt><dd>{row.license_tier ? `${row.license_tier} (${row.license_status ?? 'Unknown'})` : 'Unknown'}</dd></div>
          <div><dt>License grace ends</dt><dd>{fmt(row.license_grace_ends_at) || 'Not set'}</dd></div>
        </dl>
      </section>

      <section aria-labelledby="sync-heading">
        <h2 id="sync-heading">Sync</h2>
        <p>Last update from a Stripe webhook: {fmt(row.last_event_at)}. Row last written: {fmt(row.updated_at)}.</p>
        {stale && <p role="status">This status may be out of date. The current period ended more than a day ago and no later Stripe update has been recorded.</p>}
        <p>This page reads the copy stored from Stripe webhooks. It does not call Stripe.</p>
        {stripeUrl
          ? <p><a href={stripeUrl} rel="noopener noreferrer">Open this subscription in the Stripe dashboard</a>. Whether that dashboard is in test or live mode is Unknown; the app does not record it.</p>
          : null}
      </section>

      <section aria-labelledby="events-heading">
        <h2 id="events-heading">Webhook events</h2>
        <p>Events for this subscription are not listed. Stored webhook events hold only an event ID, a type, and a processed time, so they cannot be matched to a subscription. The newest events are on the <a href="/admin/subscriptions/events">webhook events page</a>.</p>
      </section>
    </AdminPage>
  )
}
