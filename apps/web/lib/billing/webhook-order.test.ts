import Stripe from 'stripe'
import { describe, expect, it, vi } from 'vitest'
import { billingEnv, DAY, DID, SECRET, sec, T0 } from '../testing/fixtures'
import { memoryBillingStore, type BillingStore } from './store'
import { handleStripeWebhook } from './webhook'

vi.spyOn(console, 'info').mockImplementation(() => {})
vi.spyOn(console, 'error').mockImplementation(() => {})

const env = billingEnv('price_plus,price_pro')

let n = 0
function send(store: BillingStore, type: string, object: object, at = T0) {
  const id = `evt_order_${++n}`
  const payload = JSON.stringify({ id, object: 'event', type, created: sec(at), data: { object }, api_version: '2026-10-28.endive' })
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: sec(Date.now()) })
  return handleStripeWebhook(payload, header, { store, env, now: () => new Date(T0) })
}

const sub = (o: Record<string, unknown> = {}) => ({
  id: 'sub_order', customer: 'cus_order', status: 'active', cancel_at_period_end: false,
  metadata: { did: DID }, items: { data: [{ price: { id: 'price_pro' }, current_period_end: sec(T0 + 30 * DAY) }] }, ...o,
})

describe('same-second Stripe events', () => {
  it('an incomplete event in the same second as an active one does not overwrite it', async () => {
    const store = memoryBillingStore()
    await send(store, 'customer.subscription.updated', sub({ status: 'active' }))
    await send(store, 'customer.subscription.updated', sub({ status: 'incomplete' }))
    expect((await store.subscriptionFor(DID))?.status).toBe('active')
  })

  it('a cancellation in the same second as an active event still applies', async () => {
    const store = memoryBillingStore()
    await send(store, 'customer.subscription.updated', sub({ status: 'active' }))
    await send(store, 'customer.subscription.deleted', sub({ status: 'canceled' }))
    expect(await store.subscriptionFor(DID)).toBeNull()
  })

  it('an ended subscription in the same second is not reactivated', async () => {
    const store = memoryBillingStore()
    await send(store, 'customer.subscription.updated', sub({ status: 'active' }))
    await send(store, 'customer.subscription.updated', sub({ status: 'canceled' }))
    await send(store, 'customer.subscription.updated', sub({ status: 'active' }))
    expect((await store.subscriptionFor(DID))?.status).not.toBe('active')
  })
})

describe('license_id stamped on a subscription', () => {
  it('a license the DID does not own is rejected and the subscription is not applied to the personal license', async () => {
    const store = memoryBillingStore()
    await send(store, 'customer.subscription.updated', sub({ metadata: { did: DID, license_id: 'lic_not_owned' } }))
    expect(await store.subscriptionFor(DID)).toBeNull()
  })
})
