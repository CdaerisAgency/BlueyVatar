import { requireAdmin } from '../../../lib/admin/guard'
import { listSubscriptions, subscriptionSummaryGroups } from '../../../lib/admin/subscriptions/query'
import {
  filtersToQuery,
  graceDaysLeft,
  isStaleSync,
  maskCustomerId,
  parseFilters,
  PAGE_SIZE,
  STATUS_LABEL,
  SUBSCRIPTION_STATUSES,
  summarize,
  TIER_LABEL,
  type SearchParams,
} from '../../../lib/admin/subscriptions/format'
import { Button } from '../../../components/Button'
import { AdminPage, fmt } from '../AdminBits'

export const metadata = { title: 'Subscriptions' }

const TIERS = ['plus', 'business'] as const

export default async function SubscriptionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { admin, pool } = await requireAdmin()
  const now = new Date()
  const filters = parseFilters(await searchParams)
  const [summaryData, list] = await Promise.all([subscriptionSummaryGroups(pool, now), listSubscriptions(pool, filters, now)])
  const summary = summarize(summaryData.groups)
  const shownStatuses = SUBSCRIPTION_STATUSES.filter((s) => summary.byStatus[s] > 0)
  const nextHref = list.next ? `/admin/subscriptions?${filtersToQuery(filters, list.next)}` : null

  return (
    <AdminPage admin={admin} title="Subscriptions">
      <section aria-labelledby="summary-heading">
        <h2 id="summary-heading">Summary</h2>
        <p>Counts exclude deleted accounts. Approximate MRR uses list prices in code (Plus $9, Business $49 per month), not Stripe. It counts active subscriptions only, including those set to cancel at period end until that period ends. It excludes discounts and promotion codes.</p>
        <dl>
          <div><dt>Approximate MRR</dt><dd>${summary.mrr.toLocaleString('en-US')}</dd></div>
          <div><dt>Past due</dt><dd>{summary.pastDue}</dd></div>
          <div><dt>Set to cancel at period end</dt><dd>{summary.cancelling}</dd></div>
          <div><dt>Period ends in the next 30 days</dt><dd>{summary.endingSoon}</dd></div>
          {shownStatuses.map((s) => (
            <div key={s}><dt>{STATUS_LABEL[s]}</dt><dd>{summary.byStatus[s]}</dd></div>
          ))}
        </dl>
        <p>Last update from a Stripe webhook: {fmt(summaryData.lastEventAt) || 'Unknown'}.</p>
      </section>

      <section aria-labelledby="filter-heading">
        <h2 id="filter-heading">Filters</h2>
        <form method="get" action="/admin/subscriptions">
          <p>
            <label>Status{' '}
              <select name="status" defaultValue={filters.status ?? ''}>
                <option value="">Any</option>
                {SUBSCRIPTION_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </label>{' '}
            <label>Tier{' '}
              <select name="tier" defaultValue={filters.tier ?? ''}>
                <option value="">Any</option>
                {TIERS.map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}
              </select>
            </label>
          </p>
          <p>
            <label><input type="checkbox" name="pastDue" value="yes" defaultChecked={filters.pastDue} /> Past due</label>{' '}
            <label><input type="checkbox" name="cancelAtPeriodEnd" value="yes" defaultChecked={filters.cancelAtPeriodEnd} /> Set to cancel at period end</label>{' '}
            <label><input type="checkbox" name="endingSoon" value="yes" defaultChecked={filters.endingSoon} /> Period ends in the next 30 days</label>{' '}
            <label><input type="checkbox" name="includeDeleted" value="yes" defaultChecked={filters.includeDeleted} /> Include deleted accounts</label>
          </p>
          <Button type="submit">Apply filters</Button>
        </form>
        <p>Filters combine. Applying filters starts again from the first page.</p>
      </section>

      <section aria-labelledby="list-heading">
        <h2 id="list-heading">Subscriptions</h2>
        {list.rows.length === 0 ? <p>No subscriptions match these filters.</p> : (
          <table>
            <caption>Subscriptions, most recent Stripe update first. {PAGE_SIZE} per page.</caption>
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">Tier</th>
                <th scope="col">Status</th>
                <th scope="col">Period ends</th>
                <th scope="col">Cancels at period end</th>
                <th scope="col">Grace left</th>
                <th scope="col">Customer</th>
                <th scope="col">Last Stripe update</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => {
                const grace = graceDaysLeft(r.past_due_since, now)
                const stale = isStaleSync({ status: r.status, currentPeriodEnd: r.current_period_end }, now)
                return (
                  <tr key={r.stripe_subscription_id}>
                    <td>{r.handle ? `@${r.handle}` : 'Unknown handle'}<br /><code>{r.did}</code>{r.deleted ? ' (deleted)' : ''}</td>
                    <td>{TIER_LABEL[r.tier]}</td>
                    <td>{STATUS_LABEL[r.status]}{stale ? ' (possibly stale)' : ''}</td>
                    <td>{fmt(r.current_period_end) || 'Unknown'}</td>
                    <td>{r.cancel_at_period_end ? 'Yes' : 'No'}</td>
                    <td>{grace === null ? '' : grace === 0 ? 'Ended' : `${grace} days`}</td>
                    <td><code>{maskCustomerId(r.stripe_customer_id)}</code></td>
                    <td>{fmt(r.last_event_at)}</td>
                    <td><a href={`/admin/subscriptions/${encodeURIComponent(r.stripe_subscription_id)}`}>View</a></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {nextHref && <p><a href={nextHref}>Next page</a></p>}
      </section>
    </AdminPage>
  )
}
