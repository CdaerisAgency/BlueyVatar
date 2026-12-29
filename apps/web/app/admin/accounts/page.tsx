import { redirect } from 'next/navigation'
import { TIERS } from '@blueyvatar/core/tiers'
import { limited } from '../../../lib/rate-guard'
import { requireAdmin } from '../../../lib/admin/guard'
import { LICENSE_STATUSES, PAGE_SIZE, listAccounts, listHref, parseAccountSearch } from '../../../lib/admin/accounts/search'
import { handleLabel, lastSeenLabel, repoLabel } from '../../../lib/admin/accounts/format'
import { buttonClass } from '../../../components/Button'
import { AdminPage, fmt } from '../AdminBits'

export const metadata = { title: 'Accounts' }

/** Search by exact DID or handle prefix, with tier and license status filters. Email is not searchable here. */
export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ q?: string; tier?: string; status?: string; page?: string }> }) {
  const { admin, actor, pool } = await requireAdmin()
  const parsed = parseAccountSearch(await searchParams)
  if (parsed.kind === 'did') redirect(`/admin/accounts/${encodeURIComponent(parsed.did)}`)
  const { filter, page } = parsed
  const wait = parsed.searching ? await limited(['adminAction.account', 'adminAction.ip'], actor) : null
  const msg = wait ?? parsed.error
  const list = !wait && !parsed.error ? await listAccounts(pool, filter, page) : null
  return (
    <AdminPage admin={admin} title="Accounts" msg={msg ?? undefined}>
      <p>Search by DID or handle. Email is not searchable here. Only DIDs and handles are shown.</p>
      <form method="get" action="/admin/accounts" role="search">
        <p>
          <label htmlFor="q">DID or handle prefix</label>{' '}
          <input id="q" name="q" type="search" defaultValue={filter.handlePrefix ?? ''} autoComplete="off" />
        </p>
        <p>
          <label htmlFor="tier">License tier</label>{' '}
          <select id="tier" name="tier" defaultValue={filter.tier ?? ''}>
            <option value="">Any tier</option>
            {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>{' '}
          <label htmlFor="status">License status</label>{' '}
          <select id="status" name="status" defaultValue={filter.status ?? ''}>
            <option value="">Any status</option>
            {LICENSE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </p>
        <p><button type="submit" className={buttonClass('primary')}>Search</button></p>
      </form>
      {list && (
        <>
          <table>
            <caption>{parsed.searching ? 'Matching accounts' : 'Accounts by last index update'}, page {page}</caption>
            <thead>
              <tr>
                <th scope="col">Handle</th>
                <th scope="col">DID</th>
                <th scope="col">Tier</th>
                <th scope="col">License status</th>
                <th scope="col">Repo</th>
                <th scope="col">Images</th>
                <th scope="col">Open reports</th>
                <th scope="col">Last web session activity</th>
                <th scope="col">Last index update</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.length === 0 && <tr><td colSpan={9}>No accounts match.</td></tr>}
              {list.rows.map((r) => (
                <tr key={r.did}>
                  <td><a href={`/admin/accounts/${encodeURIComponent(r.did)}`}>{handleLabel(r.handle)}</a></td>
                  <td><code>{r.did}</code></td>
                  <td>{r.tier ?? 'No personal license'}</td>
                  <td>{r.license_status ?? 'Unknown'}</td>
                  <td>{repoLabel({ active: r.active, status: r.status })}</td>
                  <td>{r.image_count}</td>
                  <td>{r.open_reports}</td>
                  <td>{lastSeenLabel(r.last_seen)}</td>
                  <td>{fmt(r.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <nav aria-label="Pages">
            {page > 1 && <a href={listHref(filter, page - 1)}>Previous page</a>}{' '}
            {list.hasNext && <a href={listHref(filter, page + 1)}>Next page</a>}
          </nav>
          <p>Up to {PAGE_SIZE} accounts per page.</p>
        </>
      )}
    </AdminPage>
  )
}
