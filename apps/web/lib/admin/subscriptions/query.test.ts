import { describe, expect, it } from 'vitest'
import { ENDING_SOON_DAYS, EVENT_LIMIT, PAGE_SIZE, type SubscriptionFilters } from './format'
import { eventsQuery, subscriptionListQuery } from './query'

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-06-15T12:00:00.000Z')
const none: SubscriptionFilters = {
  status: null,
  tier: null,
  pastDue: false,
  cancelAtPeriodEnd: false,
  endingSoon: false,
  includeDeleted: false,
  after: null,
}

describe('subscriptionListQuery', () => {
  it('hides deleted accounts and fetches one row past the page size to detect a next page', () => {
    const { text, values } = subscriptionListQuery(none, now)
    expect(text).toContain('s.deleted_at IS NULL')
    expect(values).toEqual([PAGE_SIZE + 1])
  })

  it('shows deleted accounts only when asked', () => {
    const { text } = subscriptionListQuery({ ...none, includeDeleted: true }, now)
    expect(text).not.toContain('deleted_at IS NULL')
  })

  it('binds a status value and never writes it into the SQL text', () => {
    const { text, values } = subscriptionListQuery({ ...none, status: 'unpaid' }, now)
    expect(text).not.toContain('unpaid')
    expect(values).toContain('unpaid')
  })

  it('pages by keyset position with bound values, not an offset', () => {
    const after = { lastEventAt: new Date('2026-06-01T00:00:00.000Z'), id: 'sub_9' }
    const { text, values } = subscriptionListQuery({ ...none, after }, now)
    expect(text).toContain('(s.last_event_at, s.stripe_subscription_id) <')
    expect(text).not.toMatch(/OFFSET/i)
    expect(values).toContain(after.id)
    expect(values).toContainEqual(after.lastEventAt)
  })

  it('binds the window for subscriptions ending soon from the current time', () => {
    const { values } = subscriptionListQuery({ ...none, endingSoon: true }, now)
    expect(values).toContainEqual(now)
    expect(values).toContainEqual(new Date(now.getTime() + ENDING_SOON_DAYS * DAY))
  })

  it('keeps the placeholder count equal to the value count', () => {
    const after = { lastEventAt: now, id: 'sub_1' }
    const f: SubscriptionFilters = { status: 'active', tier: 'plus', pastDue: true, cancelAtPeriodEnd: true, endingSoon: true, includeDeleted: false, after }
    const { text, values } = subscriptionListQuery(f, now)
    const placeholders = new Set(text.match(/\$\d+/g))
    expect(placeholders.size).toBe(values.length)
  })
})

describe('eventsQuery', () => {
  it('returns every type when no type is given', () => {
    const { text, values } = eventsQuery(null)
    expect(values).toEqual([null, EVENT_LIMIT])
    expect(text).toContain('LIMIT $2')
  })

  it('binds the type and keeps it out of the SQL text', () => {
    const { text, values } = eventsQuery('invoice.payment_failed')
    expect(values).toEqual(['invoice.payment_failed', EVENT_LIMIT])
    expect(text).not.toContain('invoice.payment_failed')
  })
})
