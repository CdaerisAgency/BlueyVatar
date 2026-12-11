import { PAID_TIERS, PAST_DUE_GRACE_DAYS, effectiveTier, type PaidPlan } from '@blueyvatar/core'
import { PageHeader, PageMain, Section } from '../../../components/Page'
import { Button } from '../../../components/Button'
import { requireDid } from '../../../lib/auth'
import { billingEnabled, canSwitchTo } from '../../../lib/billing/config'
import { summarize } from '../../../lib/billing/summary'
import { longDate } from '../../../lib/long-date'
import { getBillingStore } from '../../../lib/billing/store'
import { getPendingChange, stripeClient } from '../../../lib/billing/stripe'
import { getDashboardStore } from '../../../lib/dashboard-store'
import { resolvePlan } from '../../../lib/plan'
import { PRICING, formatPrice } from '../../../lib/pricing'
import { SignedInAs } from '../../../components/SignedInAs'
import { LicenseUsage } from './LicenseUsage'
import { OrgBilling } from './OrgBilling'
import { PlanList } from './PlanList'
import { NOTICE, PLAN_NAME, UNAVAILABLE } from './notices'
import { cancelPlanChange, cancelSubscription, openPortal, resumeSubscription, switchPlan } from './actions'

export const metadata = { title: 'Plan and billing' }


export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string; error?: string; done?: string; change?: string; org?: string }> }) {
  const did = await requireDid('/account/billing')
  const q = await searchParams
  const orgId = q.org || null
  if (orgId) return <OrgBilling did={did} orgId={orgId} q={q} />
  const license = await getDashboardStore().ensureLicense(did)
  const billing = getBillingStore()
  const [customer, sub, plan] = await Promise.all([billing.customerFor(did), billing.subscriptionFor(did, license.licenseId), resolvePlan(did)])
  const enabled = billingEnabled()
  const now = new Date()
  const tier = effectiveTier(license, now)
  const pastDue = license.status === 'past_due' && license.graceEndsAt
  // A downgrade waiting for the period to end lives in Stripe as a schedule. Read it each time, so a reload shows it.
  const pending = sub && enabled ? await getPendingChange({ store: billing, client: stripeClient(), baseUrl: '' }, sub, now) : null
  const summary = sub ? summarize(sub, pending) : null
  const enterprise = license.tier === 'enterprise'
  // The tier names a person currently holds, for the "(current)" marker. Enterprise is a contract and has no row on the list.
  const held = new Set<string>(sub ? [sub.tier] : [])
  const target = q.change && (PAID_TIERS as readonly string[]).includes(q.change) ? (q.change as PaidPlan) : null

  return (
    <PageMain>
      <PageHeader title="Plan and billing" intro="See your plan, change it, and manage payment and invoices." />
      <SignedInAs did={did} />
      {q.checkout && NOTICE[q.checkout] && <p role="status">{NOTICE[q.checkout]}</p>}
      {q.done && <p role="status">{q.done}</p>}
      {q.error && <p role="alert">{q.error}</p>}

      <Section title="Your plan">
      {!sub && (
        <ul>
          <li>Plan: {enterprise ? 'Enterprise (set by contract)' : plan === 'plus' ? 'Plus (included with your account)' : 'Free ($0)'}</li>
          {!enterprise && tier !== 'free' && <li>Developer tier: {tier}</li>}
        </ul>
      )}
      {summary && (
        <ul>
          <li>Plan: {summary.plan} ({summary.price})</li>
          <li>Status: {summary.status}</li>
          {summary.when && <li>{summary.when}</li>}
          {summary.change && <li>{summary.change}. You keep {summary.plan} until then.</li>}
        </ul>
      )}
      {pastDue && (
        <p role="alert">
          Your last payment failed. Paid limits continue until {longDate(license.graceEndsAt!)} ({PAST_DUE_GRACE_DAYS} days after the first failure), then the
          account returns to Free limits. Update your payment method in Manage billing. Your data, avatars, and profile are never deleted.
        </p>
      )}
      </Section>

      {!enabled && <p>{UNAVAILABLE}</p>}

      {target && held.has(target) && <p role="status">You are already on {PLAN_NAME[target]}.</p>}
      {target && !held.has(target) && canSwitchTo(target, enterprise) && sub && <ConfirmSwitch target={target} from={sub.tier} endsOn={sub.currentPeriodEnd} />}

      <PlanList subscribed={!!sub} plan={plan} enterprise={enterprise} held={held} pending={pending} />
      <Section title="How changes work">
      <ul>
        <li>Upgrades apply now, and you are charged the difference for the rest of the period.</li>
        <li>Downgrades apply at the end of the current period. You keep your plan until then.</li>
        <li>Cancellations end at the end of the period you paid for.</li>
        <li>Partial periods are not refunded.</li>
      </ul>
      </Section>

      {enabled && pending && (
        <Section title="Scheduled plan change">
          <form action={cancelPlanChange}>
            <p>Your plan changes to {PLAN_NAME[pending.tier]} on {longDate(pending.at)}. To keep {PLAN_NAME[sub!.tier]}, cancel the scheduled change.</p>
            <Button type="submit">Cancel the scheduled change (keep {PLAN_NAME[sub!.tier]})</Button>
          </form>
        </Section>
      )}

      {enabled && sub && (
        <Section title={`${PLAN_NAME[sub.tier]} subscription`}>
          {sub.cancelAtPeriodEnd ? (
            <form action={resumeSubscription}>
              <p>Your subscription is set to end. You can keep it any time before it ends.</p>
              <Button type="submit" variant="primary">Resume {PLAN_NAME[sub.tier]}</Button>
            </form>
          ) : (
            <form action={cancelSubscription}>
              <p>Cancel any time. Your plan stays until the end of the period you paid for, and you are not charged again.</p>
              <Button type="submit" variant="danger">Cancel {PLAN_NAME[sub.tier]} at the end of the period</Button>
            </form>
          )}
        </Section>
      )}

      {enabled && (customer || sub) && (
        <Section title="Payment method and invoices" intro="Update your card, see past invoices, and download receipts in the Stripe customer portal.">
          <form action={openPortal}>
            <Button type="submit">Manage billing</Button>
          </form>
        </Section>
      )}

      <LicenseUsage license={license} />
    </PageMain>
  )
}

/** Asks for confirmation before a plan switch, with the proration rule in plain words. */
function ConfirmSwitch({ target, from, endsOn }: { target: PaidPlan; from: PaidPlan; endsOn: Date | null }) {
  const name = PLAN_NAME[target]!
  const t = PRICING.find((p) => p.id === target)!
  const upgrade = t.amount > (PRICING.find((p) => p.id === from)?.amount ?? 0)
  return (
    <Section title={`Switch to ${name}`}>
      <p>
        {name} is {formatPrice(t.amount)} per month, plus tax.{' '}
        {upgrade
          ? 'You are charged the difference for the rest of this period now, and the full price at each renewal. Your renewal date stays the same.'
          : `The change happens at the end of your current period${endsOn ? ` (${longDate(endsOn)})` : ''}. You keep your current plan until then, are not charged today, and get no credit or refund for the rest of the period.`}
      </p>
      <form action={switchPlan}>
        <input type="hidden" name="tier" value={target} />
        <Button type="submit" variant="primary">{upgrade ? `Confirm switch to ${name}` : `Schedule the change to ${name}`}</Button>{' '}
        <a href="/account/billing">Keep my current plan</a>
      </form>
    </Section>
  )
}
