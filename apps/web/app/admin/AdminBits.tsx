import type { ReactNode } from 'react'
import { policyList, canViewChildSafety, QUEUES } from '@blueyvatar/core/moderation'
import { Button } from '../../components/Button'
import { PageMain } from '../../components/Page'
import type { AdminSession } from '../../lib/admin/session'
import { adminLogout, stepUpAction } from './actions'

export const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '')

export function AdminNav({ admin }: { admin: AdminSession }) {
  return (
    <nav aria-label="Admin" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-0">
      <a href="/admin" className="inline-flex min-h-11 items-center">Home</a>
      {QUEUES.filter((q) => q.name !== 'child_safety' || canViewChildSafety(admin)).map((q) => <a key={q.name} href={`/admin/queue/${q.name}`} className="inline-flex min-h-11 items-center">{q.label}</a>)}
      <a href="/admin/accounts" className="inline-flex min-h-11 items-center">Accounts</a>
      <a href="/admin/usage" className="inline-flex min-h-11 items-center">Usage</a>
      <a href="/admin/subscriptions" className="inline-flex min-h-11 items-center">Subscriptions</a>
      <a href="/admin/subscriptions/events" className="inline-flex min-h-11 items-center">Webhook events</a>
      <a href="/admin/effects" className="inline-flex min-h-11 items-center">Free effects</a>
      <a href="/admin/settings" className="inline-flex min-h-11 items-center">Settings</a>
      <a href="/admin/audit" className="inline-flex min-h-11 items-center">Audit log</a>
      {admin.role === 'owner' && <a href="/admin/admins" className="inline-flex min-h-11 items-center">Admins</a>}
      <a href="/admin/profile" className="inline-flex min-h-11 items-center">Your account</a>
      <form action={adminLogout} className="ml-auto"><Button type="submit">End admin session</Button></form>
    </nav>
  )
}

export function Msg({ text }: { text?: string }) {
  return text ? <p role="status">{text}</p> : null
}

/** Shown above sensitive forms until the admin confirms a current code. */
export function StepUpPanel({ back }: { back: string }) {
  return (
    <section aria-labelledby="step-up" className="mb-4">
      <h2 id="step-up">Confirm to make changes</h2>
      <p>Changes to roles, child-safety access, authenticators, and recovery codes need a code from your authenticator app from the last 5 minutes.</p>
      <form action={stepUpAction}>
        <input type="hidden" name="back" value={back} />
        <label>Current code <input name="code" autoComplete="one-time-code" inputMode="text" required /></label>{' '}
        <Button type="submit">Confirm</Button>
      </form>
    </section>
  )
}

/** The shared admin page frame: nav, title, optional status message. */
export function AdminPage({ admin, title, msg, children }: { admin: AdminSession; title: string; msg?: string; children: ReactNode }) {
  return (
    <PageMain>
      <AdminNav admin={admin} />
      <h1>{title}</h1>
      <Msg text={msg} />
      {children}
    </PageMain>
  )
}

/** The configured policy list. Every action cites one. */
export function PolicySelect({ idSuffix }: { idSuffix: string }) {
  return (
    <label>Policy cited (recorded in the audit log){' '}
      <select name="policy" required defaultValue="" id={`policy-${idSuffix}`}>
        <option value="" disabled>Choose a policy</option>
        {policyList().map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
  )
}
