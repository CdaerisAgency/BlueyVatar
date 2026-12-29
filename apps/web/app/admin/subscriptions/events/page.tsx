import { requireAdmin } from '../../../../lib/admin/guard'
import { recentEvents } from '../../../../lib/admin/subscriptions/query'
import { EVENT_LIMIT, parseEventType, type SearchParams, WEBHOOK_EVENT_TYPES } from '../../../../lib/admin/subscriptions/format'
import { Button } from '../../../../components/Button'
import { AdminPage, fmt } from '../../AdminBits'

export const metadata = { title: 'Webhook events' }

export default async function WebhookEventsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { admin, pool } = await requireAdmin()
  const raw = (await searchParams).type
  const type = parseEventType(Array.isArray(raw) ? raw[0] : raw)
  const events = await recentEvents(pool, type)

  return (
    <AdminPage admin={admin} title="Webhook events">
      <section aria-labelledby="notes-heading">
        <h2 id="notes-heading">About these records</h2>
        <p>Only the Stripe event types this app handles are recorded. Each record holds the Stripe event ID, its type, and the time it was processed. The payload, the object ID the event changed, and the processing result are not stored. Records are kept 7 years after processing, then deleted by the billing retention job.</p>
      </section>

      <section aria-labelledby="filter-heading">
        <h2 id="filter-heading">Filter</h2>
        <form method="get" action="/admin/subscriptions/events">
          <label>Event type{' '}
            <select name="type" defaultValue={type ?? ''}>
              <option value="">All handled types</option>
              {WEBHOOK_EVENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>{' '}
          <Button type="submit">Apply</Button>
        </form>
      </section>

      <section aria-labelledby="list-heading">
        <h2 id="list-heading">Events</h2>
        {events.length === 0 ? <p>No events match this filter.</p> : (
          <table>
            <caption>Newest {EVENT_LIMIT} recorded webhook events{type ? `, type ${type}` : ''}, newest first.</caption>
            <thead>
              <tr>
                <th scope="col">Event ID</th>
                <th scope="col">Type</th>
                <th scope="col">Processed</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.event_id}>
                  <td><code>{e.event_id}</code></td>
                  <td><code>{e.type}</code></td>
                  <td>{fmt(e.processed_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </AdminPage>
  )
}
