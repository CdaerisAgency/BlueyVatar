import { notFound } from 'next/navigation'
import { didParam } from '../../../../lib/admin/moderation'
import { requireAdmin } from '../../../../lib/admin/guard'
import { loadAccountDetail } from '../../../../lib/admin/accounts/detail'
import { deviceLabel, handleLabel, hostList, lastSeenLabel, onOff, repoLabel } from '../../../../lib/admin/accounts/format'
import { buttonClass } from '../../../../components/Button'
import { AdminPage, fmt } from '../../AdminBits'

export const metadata = { title: 'Account' }

/** Read-only account view: identity, license, usage counts, sessions, preferences, visibility, keys, orgs, and moderation counts. No email, tokens, or key material. */
export default async function AccountDetailPage({ params }: { params: Promise<{ did: string }> }) {
  const { admin, pool } = await requireAdmin()
  const did = didParam((await params).did)
  if (!did) return notFound()
  const d = await loadAccountDetail(pool, did)
  const handle = d.repo?.handle ?? null
  return (
    <AdminPage admin={admin} title="Account">
      <p>
        <a href="/admin/accounts">Back to accounts</a> · <a className={buttonClass('secondary')} href={`/admin/account?did=${encodeURIComponent(did)}`}>Open moderation view</a>
      </p>

      <h2>Identity</h2>
      <dl>
        <dt>DID</dt><dd><code>{did}</code></dd>
        <dt>Handle</dt><dd>{handleLabel(handle)}</dd>
        <dt>Repo</dt><dd>{repoLabel(d.repo)}</dd>
        <dt>Last index update</dt><dd>{d.repo ? fmt(d.repo.updated_at) : 'Unknown'}</dd>
        <dt>Suspended since</dt><dd>{d.suspendedSince ? fmt(d.suspendedSince) : 'Not suspended'}</dd>
      </dl>

      <h2>License and subscriptions</h2>
      <dl>
        <dt>Personal license tier</dt><dd>{d.license?.tier ?? 'No personal license'}</dd>
        <dt>License status</dt><dd>{d.license?.status ?? 'Unknown'}</dd>
        <dt>Grace period ends</dt><dd>{d.license?.grace_ends_at ? fmt(d.license.grace_ends_at) : 'None'}</dd>
      </dl>
      <table>
        <caption>Subscriptions (not cancelled)</caption>
        <thead>
          <tr>
            <th scope="col">Tier</th>
            <th scope="col">Status</th>
            <th scope="col">Current period ends</th>
            <th scope="col">Cancels at period end</th>
            <th scope="col">Past due since</th>
          </tr>
        </thead>
        <tbody>
          {d.subscriptions.length === 0 && <tr><td colSpan={5}>No subscriptions on record.</td></tr>}
          {d.subscriptions.map((s, i) => (
            <tr key={i}>
              <td>{s.tier}</td>
              <td>{s.status}</td>
              <td>{s.current_period_end ? fmt(s.current_period_end) : 'Unknown'}</td>
              <td>{onOff(s.cancel_at_period_end)}</td>
              <td>{s.past_due_since ? fmt(s.past_due_since) : 'None'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Content</h2>
      <dl>
        <dt>Images</dt><dd>{d.content.images}</dd>
        <dt>Blocked images (active)</dt><dd>{d.content.blocked}</dd>
        <dt>Claims</dt><dd>{d.content.claims}</dd>
        <dt>Attestations verified</dt><dd>{d.content.verified}</dd>
        <dt>Attestations failed</dt><dd>{d.content.failed}</dd>
        <dt>Attestations revoked</dt><dd>{d.content.revoked}</dd>
      </dl>

      <h2>Web sessions</h2>
      <dl>
        <dt>Sessions retained</dt><dd>{d.sessions.count}</dd>
        <dt>Last web session activity</dt><dd>{lastSeenLabel(d.sessions.last_used_at)}</dd>
        <dt>Newest session device</dt><dd>{d.sessions.count ? deviceLabel(d.sessions.device) : 'None retained'}</dd>
      </dl>
      <p>Sessions are kept for 30 days.</p>

      <h2>Notification preferences</h2>
      <dl>
        <dt>Usage alerts</dt><dd>{onOff(d.prefs?.usage_alerts)}</dd>
        <dt>Billing notices</dt><dd>{onOff(d.prefs?.billing_notices)}</dd>
        <dt>Offer notices</dt><dd>{onOff(d.prefs?.offer_notices)}</dd>
      </dl>

      <h2>Visibility</h2>
      <dl>
        <dt>Keyed access only</dt><dd>{onOff(d.visibility?.keyed_only)}</dd>
        <dt>Hidden profile</dt><dd>{onOff(d.visibility?.hidden_profile)}</dd>
        <dt>Email lookup opt-out</dt><dd>{onOff(d.visibility?.email_lookup_opt_out)}</dd>
        <dt>Domain allowlist</dt><dd>{hostList(d.visibility?.domain_allowlist)}</dd>
        <dt>Custom domain</dt><dd>{d.domain ? `${d.domain.hostname} (${d.domain.status}${d.domain.verified_at ? `, verified ${fmt(d.domain.verified_at)}` : ''})` : 'None'}</dd>
      </dl>

      <table>
        <caption>API keys on personal licenses</caption>
        <thead>
          <tr>
            <th scope="col">Kind</th>
            <th scope="col">Active</th>
            <th scope="col">Expired</th>
            <th scope="col">Revoked</th>
          </tr>
        </thead>
        <tbody>
          <tr><th scope="row">Secret</th><td>{d.keys.secret.active}</td><td>{d.keys.secret.expired}</td><td>{d.keys.secret.revoked}</td></tr>
          <tr><th scope="row">Publishable</th><td>{d.keys.publishable.active}</td><td>{d.keys.publishable.expired}</td><td>{d.keys.publishable.revoked}</td></tr>
        </tbody>
      </table>

      <h2>Organizations</h2>
      {d.orgs.length === 0 ? <p>No organization memberships.</p> : (
        <ul>
          {d.orgs.map((o, i) => <li key={i}>{o.name} ({o.role})</li>)}
        </ul>
      )}

      <h2>Moderation</h2>
      <dl>
        <dt>Reports, open</dt><dd>{d.reports.open}</dd>
        <dt>Reports, total</dt><dd>{d.reports.total}</dd>
      </dl>
      <table>
        <caption>Admin actions on this account</caption>
        <thead>
          <tr>
            <th scope="col">Action</th>
            <th scope="col">Count</th>
            <th scope="col">Last</th>
          </tr>
        </thead>
        <tbody>
          {d.actions.length === 0 && <tr><td colSpan={3}>No admin actions on record.</td></tr>}
          {d.actions.map((a) => (
            <tr key={a.action}>
              <td>{a.action}</td>
              <td>{a.n}</td>
              <td>{fmt(a.last_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Case details and reasons are in the moderation view.</p>
    </AdminPage>
  )
}
