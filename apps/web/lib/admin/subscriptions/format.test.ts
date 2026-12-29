import { describe, expect, it } from 'vitest'
import {
  approximateMrr,
  decodeCursor,
  encodeCursor,
  filtersToQuery,
  graceDaysLeft,
  isStaleSync,
  maskCustomerId,
  parseEventType,
  parseFilters,
  stripeDashboardUrl,
  summarize,
  type SummaryGroup,
} from './format'

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-06-15T12:00:00.000Z')

describe('parseFilters', () => {
  it('drops status and tier values outside the allowlists, so nothing unchecked reaches SQL', () => {
    const f = parseFilters({ status: "active' OR 1=1 --", tier: 'enterprise' })
    expect(f.status).toBeNull()
    expect(f.tier).toBeNull()
  })

  it('keeps valid status and tier values and reads flags only when set to yes', () => {
    const f = parseFilters({ status: 'past_due', tier: 'business', pastDue: 'yes', endingSoon: 'on' })
    expect(f.status).toBe('past_due')
    expect(f.tier).toBe('business')
    expect(f.pastDue).toBe(true)
    expect(f.endingSoon).toBe(false)
  })

  it('reads the first value when a parameter repeats', () => {
    expect(parseFilters({ status: ['unpaid', 'active'] }).status).toBe('unpaid')
  })

  it('round-trips through filtersToQuery, including the cursor', () => {
    const after = { lastEventAt: new Date('2026-06-01T00:00:00.000Z'), id: 'sub_123' }
    const f = parseFilters({ status: 'active', tier: 'plus', cancelAtPeriodEnd: 'yes', includeDeleted: 'yes', after: encodeCursor(after) })
    const again = parseFilters(Object.fromEntries(new URLSearchParams(filtersToQuery(f, f.after))))
    expect(again).toEqual(f)
  })
})

describe('cursor', () => {
  it('round-trips a position', () => {
    const c = { lastEventAt: new Date('2026-06-01T10:20:30.000Z'), id: 'sub_abc' }
    expect(decodeCursor(encodeCursor(c))).toEqual(c)
  })

  it('returns null for a missing, malformed, or non-subscription cursor', () => {
    expect(decodeCursor(undefined)).toBeNull()
    expect(decodeCursor('not-a-cursor')).toBeNull()
    expect(decodeCursor(Buffer.from('2026-06-01T00:00:00.000Z|cus_1').toString('base64url'))).toBeNull()
    expect(decodeCursor(Buffer.from('garbage|sub_1').toString('base64url'))).toBeNull()
  })
})

describe('graceDaysLeft', () => {
  it('counts whole days left, rounding a partial day up', () => {
    expect(graceDaysLeft(new Date(now.getTime() - 1 * DAY), now)).toBe(6)
    expect(graceDaysLeft(new Date(now.getTime() - 6.5 * DAY), now)).toBe(1)
  })

  it('reads 0 once the seven-day grace has ended, and null when not past due', () => {
    expect(graceDaysLeft(new Date(now.getTime() - 9 * DAY), now)).toBe(0)
    expect(graceDaysLeft(null, now)).toBeNull()
  })
})

describe('isStaleSync', () => {
  it('flags an active subscription whose period ended more than a day ago', () => {
    expect(isStaleSync({ status: 'active', currentPeriodEnd: new Date(now.getTime() - 2 * DAY) }, now)).toBe(true)
  })

  it('does not flag a period that ended within the day allowed for webhook delay, or other statuses', () => {
    expect(isStaleSync({ status: 'active', currentPeriodEnd: new Date(now.getTime() - 60 * 60 * 1000) }, now)).toBe(false)
    expect(isStaleSync({ status: 'canceled', currentPeriodEnd: new Date(now.getTime() - 2 * DAY) }, now)).toBe(false)
    expect(isStaleSync({ status: 'active', currentPeriodEnd: null }, now)).toBe(false)
  })
})

describe('stripeDashboardUrl and maskCustomerId', () => {
  it('builds a link only for a well-formed subscription ID', () => {
    expect(stripeDashboardUrl('sub_1ABC')).toBe('https://dashboard.stripe.com/subscriptions/sub_1ABC')
    expect(stripeDashboardUrl('sub_1ABC/../x')).toBeNull()
  })

  it('keeps the prefix and last four characters of a customer ID', () => {
    expect(maskCustomerId('cus_NffrFeUfNV2Hib')).toBe('cus_...2Hib')
    expect(maskCustomerId(null)).toBe('Unknown')
  })
})

describe('approximateMrr and summarize', () => {
  it('prices active subscriptions at list price per month', () => {
    expect(approximateMrr([{ tier: 'plus', count: 2 }, { tier: 'business', count: 1 }])).toBe(67)
    expect(approximateMrr([{ tier: 'enterprise', count: 5 }])).toBe(0)
  })

  it('counts only active subscriptions toward MRR but counts every status in the totals', () => {
    const groups: SummaryGroup[] = [
      { tier: 'plus', status: 'active', n: 3, cancelling: 1, endingSoon: 2 },
      { tier: 'plus', status: 'trialing', n: 4, cancelling: 0, endingSoon: 0 },
      { tier: 'business', status: 'past_due', n: 1, cancelling: 0, endingSoon: 1 },
    ]
    const s = summarize(groups)
    expect(s.mrr).toBe(27)
    expect(s.byStatus.active).toBe(3)
    expect(s.byStatus.trialing).toBe(4)
    expect(s.pastDue).toBe(1)
    expect(s.cancelling).toBe(1)
    expect(s.endingSoon).toBe(3)
  })
})

describe('parseEventType', () => {
  it('accepts Stripe-style type names and rejects anything else', () => {
    expect(parseEventType('customer.subscription.updated')).toBe('customer.subscription.updated')
    expect(parseEventType("x' OR '1'='1")).toBeNull()
    expect(parseEventType(undefined)).toBeNull()
  })
})
