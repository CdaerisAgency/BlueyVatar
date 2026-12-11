import { EmptyState, Note, Notices, PageHeader, PageMain, Section, TableBox } from '../../../components/Page'
import { Button } from '../../../components/Button'
import { requireDid } from '../../../lib/auth'
import { cfSaasConfig, fallbackOrigin, getHostname, type HostnameState } from '../../../lib/cf-saas'
import { getDomainStore } from '../../../lib/domain-store'
import { resolvePlan } from '../../../lib/plan'
import { limited } from '../../../lib/rate-guard'
import { reportError } from '../../../lib/obs'
import { removeDomain } from './actions'
import { DomainForm } from './DomainForm'

import { PollRefresh } from './PollRefresh'
import { SignedInAs } from '../../../components/SignedInAs'

export const metadata = { title: 'Custom profile domain' }

export default async function DomainPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const did = await requireDid('/account/domain')
  const { error } = await searchParams
  const cfg = cfSaasConfig()
  const target = fallbackOrigin()
  const plus = (await resolvePlan(did)) === 'plus'
  const store = getDomainStore()
  let row = await store.get(did)

  // Poll Cloudflare for the current state and the TXT records to show. Saving a changed status here is deliberate:
  // it is an idempotent copy of Cloudflare's answer, rate limited per account, and a failure is reported and skipped.
  let live: HostnameState | null = null
  // Over the refresh limit the page shows the stored state and skips the Cloudflare call.
  if (row && cfg && !(await limited(['domainRefresh.did'], did))) {
    try {
      live = await getHostname(cfg, row.cfId)
      if (live.status !== row.status) {
        await store.setStatus(did, live.status)
        row = { ...row, status: live.status }
      }
    } catch (err) {
      reportError('domain status refresh failed', err)
      // Keep the stored state; the next refresh retries.
    }
  }

  return (
    <PageMain>
      <PageHeader title="Custom profile domain" intro="Serve your profile from your own subdomain, such as me.example.com." />
      <SignedInAs did={did} />
      <Notices error={error} />

      {!cfg || !target ? (
        <p>Custom domains are not available yet. Check back soon.</p>
      ) : !plus && !row ? (
        <Note>
          <p>
            <strong>Custom profile domains are part of the Plus plan.</strong> You are on the Free plan, so this page is locked.
          </p>
        </Note>
      ) : null}

      {cfg && target && row && (
        <Section title={row.hostname}>
          <p>
            Status:{' '}
            {row.status === 'active'
              ? 'Active. Your profile is served from this domain.'
              : row.status === 'failed'
                ? 'Failed. Remove the domain and check the records below before trying again.'
                : 'Waiting for DNS. This page checks every 15 seconds.'}
          </p>
          {row.status !== 'active' && (
            <>
              <p>Add these records at your DNS provider.</p>
              <TableBox label="DNS records">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Name</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>CNAME</td>
                    <td>
                      <code>{row.hostname}</code>
                    </td>
                    <td>
                      <code>{target}</code>
                    </td>
                  </tr>
                  {live?.records.map((r) => (
                    <tr key={`${r.name}${r.value}`}>
                      <td>TXT ({r.purpose === 'hostname' ? 'hostname validation' : 'certificate validation'})</td>
                      <td>
                        <code>{r.name}</code>
                      </td>
                      <td>
                        <code>{r.value}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </TableBox>
              {live && live.records.length === 0 && <p>The validation records are still being generated. They appear here shortly.</p>}
              {live?.errors.map((e) => (
                <p key={e}>{e}</p>
              ))}
            </>
          )}
          <PollRefresh active={row.status === 'pending'} />
          <form action={removeDomain}>
            <Button type="submit" variant="danger">Remove domain</Button>
          </form>
        </Section>
      )}

      {cfg && target && !row && plus && (
        <Section title="Add a domain">
          <EmptyState>You have no custom domain yet. Enter a subdomain you control, then add the DNS records we show you.</EmptyState>
          <DomainForm />
        </Section>
      )}

      <Section title="Using a root domain">
        <p>
          Root domains such as example.com cannot be served this way. Instead, set your account handle to your domain. Once your handle is the domain,
          /p/{'{domain}'} on BlueyVatar shows your profile.
        </p>
      </Section>
    </PageMain>
  )
}
