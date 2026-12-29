import { periodStartOf } from '@blueyvatar/core'
import { requireAdmin } from '../../../lib/admin/guard'
import { lastUtcDays, monthOptions, parsePeriod, shiftPeriod } from '../../../lib/admin/usage/periods'
import {
  currentSettings,
  dailyTotals,
  monthTotals,
  nearLimitLicenses,
  topDids,
  topLicenses,
  type TopDid,
  type TopLicense,
} from '../../../lib/admin/usage/queries'
import { AdminPage, fmt } from '../AdminBits'

export const metadata = { title: 'Usage' }

const count = (n: number) => n.toLocaleString('en-US')

function TopLicenseTable({ caption, rows }: { caption: string; rows: TopLicense[] }) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">License</th>
          <th scope="col">Tier</th>
          <th scope="col">Status</th>
          <th scope="col">Count</th>
        </tr>
      </thead>
      <tbody>
        {rows.length ? (
          rows.map((r) => (
            <tr key={r.licenseId}>
              <td><a href={`/admin/usage/license/${encodeURIComponent(r.licenseId)}`}><code>{r.licenseId}</code></a></td>
              <td>{r.tier}</td>
              <td>{r.status}</td>
              <td>{count(r.count)}</td>
            </tr>
          ))
        ) : (
          <tr><td colSpan={4}>No usage recorded for this month.</td></tr>
        )}
      </tbody>
    </table>
  )
}

function TopDidTable({ caption, rows }: { caption: string; rows: TopDid[] }) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Account (DID)</th>
          <th scope="col">Count</th>
        </tr>
      </thead>
      <tbody>
        {rows.length ? (
          rows.map((r) => (
            <tr key={r.did}>
              <td><a href={`/admin/usage/account/${encodeURIComponent(r.did)}`}><code>{r.did}</code></a></td>
              <td>{count(r.count)}</td>
            </tr>
          ))
        ) : (
          <tr><td colSpan={2}>No usage recorded for this month.</td></tr>
        )}
      </tbody>
    </table>
  )
}

export default async function UsagePage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { admin, pool } = await requireAdmin()
  const now = new Date()
  const { period: rawPeriod } = await searchParams
  const period = parsePeriod(rawPeriod, now) ?? periodStartOf(now)
  const prev = shiftPeriod(period, -1)
  const days = lastUtcDays(now, 30)
  const today = days[0]!
  const settings = await currentSettings(pool)

  const [totals, daily, near, topOrigin, topProfile, topTransform, topBytes] = await Promise.all([
    monthTotals(pool, [period, prev]),
    dailyTotals(pool, days),
    nearLimitLicenses(pool, settings, periodStartOf(now), today),
    topLicenses(pool, period, 'origin_resolution'),
    topLicenses(pool, period, 'profile_json'),
    topDids(pool, period, 'transform'),
    topDids(pool, period, 'bytes_delivered'),
  ])
  const cur = totals.get(period)!
  const before = totals.get(prev)!

  return (
    <AdminPage admin={admin} title="Usage">
      <form method="get" action="/admin/usage">
        <label htmlFor="usage-period">Month</label>{' '}
        <select id="usage-period" name="period" defaultValue={period}>
          {monthOptions(now, 12).map((p) => (
            <option key={p} value={p.slice(0, 7)}>{p.slice(0, 7)}</option>
          ))}
        </select>{' '}
        <button type="submit">Show</button>
      </form>
      {rawPeriod !== undefined && parsePeriod(rawPeriod, now) === null && (
        <p role="alert">{`"${rawPeriod}" is not a month that can be shown. Showing ${period.slice(0, 7)}.`}</p>
      )}
      <p>
        Read at {fmt(now)}. Counters are written in batches by the delivery service, so the newest counts can trail by about a
        second. <a href={`/admin/usage/export?period=${period.slice(0, 7)}`}>Download CSV of license usage for {period.slice(0, 7)}</a>
        {' '}(at most 10,000 rows).
      </p>

      <section>
        <h2>Not measured here</h2>
        <ul>
          <li>Transforms and bytes delivered are recorded per account (DID), not per license. Per-license figures are not available.</li>
          <li>Transforms and bytes delivered have no daily history. Only monthly totals are stored.</li>
          <li>Per-API-key usage is not recorded. API keys have no counter.</li>
          <li>Edge bandwidth from the CDN: Unknown.</li>
          <li>Rate-limit windows show live state only, not history.</li>
        </ul>
      </section>

      <section>
        <h2>Totals</h2>
        <table>
          <caption>Totals by meter for {period.slice(0, 7)} and the month before</caption>
          <thead>
            <tr>
              <th scope="col">Meter</th>
              <th scope="col">Counted per</th>
              <th scope="col">{period.slice(0, 7)}</th>
              <th scope="col">{prev.slice(0, 7)}</th>
            </tr>
          </thead>
          <tbody>
            <tr><th scope="row">origin_resolution</th><td>License</td><td>{count(cur.origin_resolution)}</td><td>{count(before.origin_resolution)}</td></tr>
            <tr><th scope="row">profile_json</th><td>License</td><td>{count(cur.profile_json)}</td><td>{count(before.profile_json)}</td></tr>
            <tr><th scope="row">transform</th><td>Account (DID)</td><td>{count(cur.transform)}</td><td>{count(before.transform)}</td></tr>
            <tr><th scope="row">bytes_delivered</th><td>Account (DID)</td><td>{count(cur.bytes_delivered)}</td><td>{count(before.bytes_delivered)}</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Licenses at 80% or more of their cap now</h2>
        <p>Paid tiers are measured on this month. Free is measured on today (UTC). Enterprise has no fixed cap.</p>
        <table>
          <caption>Licenses at or over an alert threshold</caption>
          <thead>
            <tr>
              <th scope="col">License</th>
              <th scope="col">Tier</th>
              <th scope="col">Measured on</th>
              <th scope="col">Used</th>
              <th scope="col">Cap</th>
              <th scope="col">Percent</th>
              <th scope="col">Alerts sent this month</th>
            </tr>
          </thead>
          <tbody>
            {near.length ? (
              near.map((n) => (
                <tr key={n.licenseId}>
                  <td><a href={`/admin/usage/license/${encodeURIComponent(n.licenseId)}`}><code>{n.licenseId}</code></a></td>
                  <td>{n.tier}</td>
                  <td>{n.limit.basis === 'month' ? 'This month' : 'Today (UTC)'}</td>
                  <td>{count(n.used)}</td>
                  <td>{count(n.limit.volume)} per {n.limit.basis}</td>
                  <td>{n.percent.toFixed(1)}%</td>
                  <td>{n.alerts.length ? n.alerts.map((t) => `${t}%`).join(', ') : 'None'}</td>
                </tr>
              ))
            ) : (
              <tr><td colSpan={7}>No license is at 80% or more of its cap right now.</td></tr>
            )}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Last 30 days (UTC)</h2>
        <table>
          <caption>Daily license usage, newest first</caption>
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
                <td>{count(daily.get(d)!.origin_resolution)}</td>
                <td>{count(daily.get(d)!.profile_json)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Top licenses</h2>
        <TopLicenseTable caption={`Top ${topOrigin.length} licenses by origin_resolution, ${period.slice(0, 7)}`} rows={topOrigin} />
        <TopLicenseTable caption={`Top ${topProfile.length} licenses by profile_json, ${period.slice(0, 7)}`} rows={topProfile} />
      </section>

      <section>
        <h2>Top accounts</h2>
        <TopDidTable caption={`Top ${topTransform.length} accounts by transform, ${period.slice(0, 7)}`} rows={topTransform} />
        <TopDidTable caption={`Top ${topBytes.length} accounts by bytes_delivered, ${period.slice(0, 7)}`} rows={topBytes} />
      </section>
    </AdminPage>
  )
}
