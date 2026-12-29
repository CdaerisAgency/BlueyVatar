import { periodStartOf } from '@blueyvatar/core'
import { notFound } from 'next/navigation'
import { requireAdmin } from '../../../../../lib/admin/guard'
import { DID_RE } from '../../../../../lib/admin/moderation'
import { limitFor } from '../../../../../lib/admin/usage/limits'
import { lastUtcDays } from '../../../../../lib/admin/usage/periods'
import {
  currentSettings,
  licenseAlerts,
  licenseDailyHistory,
  licenseMonthlyHistory,
  licenseRecord,
  zeroCounts,
  type Counts,
} from '../../../../../lib/admin/usage/queries'
import { AdminPage, fmt } from '../../../AdminBits'

export const metadata = { title: 'License usage' }

const LICENSE_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
const count = (n: number) => n.toLocaleString('en-US')

export default async function LicenseUsagePage({ params }: { params: Promise<{ licenseId: string }> }) {
  const { admin, pool } = await requireAdmin()
  const { licenseId } = await params
  if (!LICENSE_ID_RE.test(licenseId)) return notFound()

  const now = new Date()
  const period = periodStartOf(now)
  const days = lastUtcDays(now, 30)
  const [settings, rec, monthly, daily, alerts] = await Promise.all([
    currentSettings(pool),
    licenseRecord(pool, licenseId),
    licenseMonthlyHistory(pool, licenseId),
    licenseDailyHistory(pool, licenseId, days),
    licenseAlerts(pool, licenseId),
  ])
  if (!rec) return notFound()

  const limit = limitFor(rec.tier, settings)
  const byMonth = new Map<string, Counts>()
  for (const r of monthly) {
    const c = byMonth.get(r.period) ?? zeroCounts()
    c[r.meter] = r.count
    byMonth.set(r.period, c)
  }
  const byDay = new Map<string, Counts>(days.map((d) => [d, zeroCounts()]))
  for (const r of daily) byDay.get(r.day)![r.meter] = r.count
  const monthNow = byMonth.get(period)?.origin_resolution ?? 0
  const todayNow = byDay.get(days[0]!)!.origin_resolution

  return (
    <AdminPage admin={admin} title="License usage">
      <section>
        <h2>License</h2>
        <p><code>{rec.licenseId}</code></p>
        <dl>
          <dt>Tier</dt>
          <dd>{rec.tier}</dd>
          <dt>Status</dt>
          <dd>{rec.status}</dd>
          <dt>Term</dt>
          <dd>{rec.term ?? 'Unknown'}</dd>
          <dt>Grace period ends</dt>
          <dd>{rec.graceEndsAt ? fmt(new Date(rec.graceEndsAt)) : 'None'}</dd>
          <dt>Organization license</dt>
          <dd>{rec.org ? 'Yes' : 'No'}</dd>
          <dt>Owner</dt>
          <dd>
            {DID_RE.test(rec.owner) ? <a href={`/admin/usage/account/${encodeURIComponent(rec.owner)}`}><code>{rec.owner}</code></a> : 'Unknown'}
          </dd>
          <dt>Cap</dt>
          <dd>{limit ? `${count(limit.volume)} origin_resolution per ${limit.basis === 'month' ? 'month' : 'day'}` : 'No fixed cap (Enterprise)'}</dd>
          <dt>This month, origin_resolution</dt>
          <dd>{count(monthNow)}</dd>
          <dt>Today (UTC), origin_resolution</dt>
          <dd>{count(todayNow)}</dd>
        </dl>
      </section>

      <section>
        <h2>Monthly history</h2>
        <table>
          <caption>Monthly counts for this license, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">origin_resolution</th>
              <th scope="col">profile_json</th>
            </tr>
          </thead>
          <tbody>
            {byMonth.size ? (
              [...byMonth.entries()].map(([p, c]) => (
                <tr key={p}>
                  <th scope="row">{p.slice(0, 7)}</th>
                  <td>{count(c.origin_resolution)}</td>
                  <td>{count(c.profile_json)}</td>
                </tr>
              ))
            ) : (
              <tr><td colSpan={3}>No monthly usage recorded.</td></tr>
            )}
          </tbody>
        </table>
        <p>Transforms and bytes delivered are not recorded per license. See the account page for those.</p>
      </section>

      <section>
        <h2>Last 30 days (UTC)</h2>
        <table>
          <caption>Daily counts for this license, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">origin_resolution</th>
              <th scope="col">profile_json</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d}>
                <th scope="row">{d}</th>
                <td>{count(byDay.get(d)!.origin_resolution)}</td>
                <td>{count(byDay.get(d)!.profile_json)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Alerts</h2>
        <table>
          <caption>Usage alerts recorded for this license, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Threshold</th>
            </tr>
          </thead>
          <tbody>
            {alerts.length ? (
              alerts.map((a) => (
                <tr key={`${a.period}-${a.threshold}`}>
                  <td>{a.period.slice(0, 7)}</td>
                  <td>{a.threshold}%</td>
                </tr>
              ))
            ) : (
              <tr><td colSpan={2}>No alerts recorded.</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </AdminPage>
  )
}
