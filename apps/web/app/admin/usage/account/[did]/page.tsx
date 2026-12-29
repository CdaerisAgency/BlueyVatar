import { notFound } from 'next/navigation'
import { requireAdmin } from '../../../../../lib/admin/guard'
import { DID_RE } from '../../../../../lib/admin/moderation'
import { lastUtcDays } from '../../../../../lib/admin/usage/periods'
import {
  didPersonalLicenses,
  didProfileDays,
  didServiceHistory,
  zeroCounts,
  type Counts,
} from '../../../../../lib/admin/usage/queries'
import { AdminPage } from '../../../AdminBits'

export const metadata = { title: 'Account usage' }

const count = (n: number) => n.toLocaleString('en-US')

export default async function AccountUsagePage({ params }: { params: Promise<{ did: string }> }) {
  const { admin, pool } = await requireAdmin()
  const { did } = await params
  const subject = decodeURIComponent(did)
  if (!DID_RE.test(subject)) return notFound()

  const days = lastUtcDays(new Date(), 30)
  const [service, profile, licenses] = await Promise.all([
    didServiceHistory(pool, subject),
    didProfileDays(pool, subject, days),
    didPersonalLicenses(pool, subject),
  ])

  const byMonth = new Map<string, Counts>()
  for (const r of service) {
    const c = byMonth.get(r.period) ?? zeroCounts()
    c[r.meter] = r.count
    byMonth.set(r.period, c)
  }
  const profileByDay = new Map(profile.map((p) => [p.day, p]))

  return (
    <AdminPage admin={admin} title="Account usage">
      <section>
        <h2>Account</h2>
        <p><code>{subject}</code></p>
        <p>Transforms and bytes delivered are counted per account. Profile views and JSON calls are counted per day.</p>
      </section>

      <section>
        <h2>Service use by month</h2>
        <table>
          <caption>Transforms and bytes delivered for this account, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">transform</th>
              <th scope="col">bytes_delivered</th>
            </tr>
          </thead>
          <tbody>
            {byMonth.size ? (
              [...byMonth.entries()].map(([p, c]) => (
                <tr key={p}>
                  <th scope="row">{p.slice(0, 7)}</th>
                  <td>{count(c.transform)}</td>
                  <td>{count(c.bytes_delivered)}</td>
                </tr>
              ))
            ) : (
              <tr><td colSpan={3}>No service use recorded.</td></tr>
            )}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Profile views, last 30 days (UTC)</h2>
        <table>
          <caption>Profile views and JSON calls for this account, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Views</th>
              <th scope="col">JSON calls</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const p = profileByDay.get(d)
              return (
                <tr key={d}>
                  <th scope="row">{d}</th>
                  <td>{count(p?.views ?? 0)}</td>
                  <td>{count(p?.jsonCalls ?? 0)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Personal licenses</h2>
        <table>
          <caption>Personal licenses owned by this account (organization licenses are not listed)</caption>
          <thead>
            <tr>
              <th scope="col">License</th>
              <th scope="col">Tier</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {licenses.length ? (
              licenses.map((l) => (
                <tr key={l.licenseId}>
                  <td><a href={`/admin/usage/license/${encodeURIComponent(l.licenseId)}`}><code>{l.licenseId}</code></a></td>
                  <td>{l.tier}</td>
                  <td>{l.status}</td>
                </tr>
              ))
            ) : (
              <tr><td colSpan={3}>No personal licenses.</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </AdminPage>
  )
}
