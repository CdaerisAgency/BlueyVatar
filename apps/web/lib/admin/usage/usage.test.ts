import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type SiteSettings } from '@blueyvatar/core/settings'
import { csvCell, csvLine, EXPORT_ROW_CAP, licenseCsv } from './csv'
import { limitFor, nearLimit, thresholdReached, type LicenseUsage, type UsageLimit } from './limits'
import { lastUtcDays, monthOptions, parsePeriod, shiftPeriod } from './periods'
import {
  dailyTotals,
  licenseMonthlyHistory,
  licensePeriodRows,
  monthTotals,
  nearLimitLicenses,
  topDids,
  topLicenses,
  type Q,
} from './queries'

const NOW = new Date('2026-12-29T12:00:00Z')

/** A pool whose successive query calls return the given results, in order. */
function fakeDb(...results: { rows: unknown[] }[]) {
  const query = vi.fn()
  for (const r of results) query.mockResolvedValueOnce(r)
  return { q: { query } as unknown as Q, query }
}

describe('period helpers', () => {
  it('accepts a real month up to and including the current UTC month', () => {
    expect(parsePeriod('2026-12', NOW)).toBe('2026-12-01')
    expect(parsePeriod('2026-01', NOW)).toBe('2026-01-01')
  })

  it('rejects future months, impossible months, and malformed values', () => {
    expect(parsePeriod('2027-01', NOW)).toBeNull()
    expect(parsePeriod('2026-13', NOW)).toBeNull()
    expect(parsePeriod('2026-00', NOW)).toBeNull()
    expect(parsePeriod('2026-5', NOW)).toBeNull()
    expect(parsePeriod('2026-12-01', NOW)).toBeNull()
    expect(parsePeriod(undefined, NOW)).toBeNull()
  })

  it('steps months across a year boundary', () => {
    expect(shiftPeriod('2026-01-01', -1)).toBe('2025-12-01')
    expect(shiftPeriod('2025-12-01', 1)).toBe('2026-01-01')
  })

  it('lists month options newest first across a year boundary', () => {
    expect(monthOptions(new Date('2026-02-10T00:00:00Z'), 3)).toEqual(['2026-02-01', '2026-01-01', '2025-12-01'])
  })

  it('lists UTC days newest first across a February boundary', () => {
    expect(lastUtcDays(new Date('2026-03-01T00:30:00Z'), 3)).toEqual(['2026-03-01', '2026-02-28', '2026-02-27'])
  })
})

describe('limits', () => {
  it('reads the daily cap for Free and the monthly cap for paid tiers from the defaults', () => {
    expect(limitFor('free')).toEqual({ basis: 'day', volume: DEFAULT_SETTINGS.keyedDaily.free })
    expect(limitFor('plus')).toEqual({ basis: 'month', volume: DEFAULT_SETTINGS.keyedMonthly.plus })
  })

  it('uses an admin override from site settings instead of the default', () => {
    const tuned: SiteSettings = { ...DEFAULT_SETTINGS, keyedMonthly: { ...DEFAULT_SETTINGS.keyedMonthly, plus: 75_000 } }
    expect(limitFor('plus', tuned)).toEqual({ basis: 'month', volume: 75_000 })
  })

  it('has no cap for Enterprise', () => {
    expect(limitFor('enterprise')).toBeNull()
  })

  it('reports 80 percent inclusively and 100 percent inclusively, with nothing below 80', () => {
    const limit: UsageLimit = { basis: 'month', volume: 50_000 }
    expect(thresholdReached(39_999, limit)).toBeNull()
    expect(thresholdReached(40_000, limit)).toBe(80)
    expect(thresholdReached(49_999, limit)).toBe(80)
    expect(thresholdReached(50_000, limit)).toBe(100)
    expect(thresholdReached(60_000, limit)).toBe(100)
  })

  it('keeps only licenses at 80 percent or more, measured on today for Free and the month for paid tiers', () => {
    const plusVolume = DEFAULT_SETTINGS.keyedMonthly.plus
    const rows: LicenseUsage[] = [
      { licenseId: 'lic-a', tier: 'plus', status: 'active', monthly: Math.ceil(plusVolume * 0.8), daily: 0, alerts: [80] },
      { licenseId: 'lic-b', tier: 'plus', status: 'active', monthly: Math.floor(plusVolume * 0.5), daily: 0, alerts: [] },
      { licenseId: 'lic-c', tier: 'free', status: 'active', monthly: 0, daily: DEFAULT_SETTINGS.keyedDaily.free, alerts: [] },
      { licenseId: 'lic-f', tier: 'free', status: 'active', monthly: 5_000_000, daily: 10, alerts: [] },
      { licenseId: 'lic-e', tier: 'enterprise', status: 'active', monthly: 999_999_999, daily: 0, alerts: [] },
      { licenseId: 'lic-p', tier: 'plus', status: 'active', monthly: plusVolume, daily: 0, alerts: [] },
    ]
    const flagged = nearLimit(rows)
    expect(flagged.map((f) => [f.licenseId, f.level])).toEqual([
      ['lic-c', 100],
      ['lic-p', 100],
      ['lic-a', 80],
    ])
    expect(flagged[0]!.used).toBe(DEFAULT_SETTINGS.keyedDaily.free)
  })
})

describe('CSV escaping', () => {
  it('prefixes formula-leading values with an apostrophe and quotes cells that need it', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('+1')).toBe(`'+1`)
    expect(csvCell('-5')).toBe(`'-5`)
    expect(csvCell('@sum')).toBe(`'@sum`)
  })

  it('quotes cells with commas and line breaks, and writes null as an empty cell', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('a\nb')).toBe('"a\nb"')
    expect(csvCell(null)).toBe('')
    expect(csvCell(42)).toBe('42')
    expect(csvLine(['x', 1, null])).toBe('x,1,')
  })

  it('writes the included volume for the tier at export time, and blanks it for Enterprise', () => {
    const body = licenseCsv(
      '2026-12-01',
      [
        { license_id: 'lic-1', tier: 'free', status: 'active', origin_resolution: 12, profile_json: 0 },
        { license_id: 'lic-2', tier: 'enterprise', status: 'active', origin_resolution: 5, profile_json: 1 },
      ],
    )
    const lines = body.trimEnd().split('\r\n')
    expect(lines[0]).toBe('license_id,tier,status,period,origin_resolution,profile_json,included_volume,included_per')
    expect(lines[1]).toBe(`lic-1,free,active,2026-12-01,12,0,${DEFAULT_SETTINGS.keyedDaily.free},day`)
    expect(lines[2]).toBe('lic-2,enterprise,active,2026-12-01,5,1,,')
  })
})

describe('query builders', () => {
  it('rejects a service meter where a license meter is required, and the reverse for DIDs', async () => {
    const { q } = fakeDb()
    await expect(topLicenses(q, '2026-12-01', 'transform' as never)).rejects.toThrow('not a license meter')
    await expect(topDids(q, '2026-12-01', 'origin_resolution' as never)).rejects.toThrow('not a service meter')
  })

  it('caps a top-N list at 100 rows whatever limit a caller asks for', async () => {
    const { q, query } = fakeDb({ rows: [] })
    await topLicenses(q, '2026-12-01', 'origin_resolution', 500)
    expect(query.mock.calls[0]![1]).toEqual(['2026-12-01', 'origin_resolution', 100])
  })

  it('sums monthly totals per meter across both tables, zero-fills, and ignores periods it did not ask for', async () => {
    const { q } = fakeDb({
      rows: [
        { period: '2026-12-01', meter: 'origin_resolution', total: '120' },
        { period: '2026-12-01', meter: 'transform', total: '7' },
        { period: '2026-06-01', meter: 'profile_json', total: '999' },
      ],
    })
    const totals = await monthTotals(q, ['2026-12-01', '2026-11-01'])
    expect(totals.get('2026-12-01')).toEqual({ origin_resolution: 120, profile_json: 0, transform: 7, bytes_delivered: 0 })
    expect(totals.get('2026-11-01')).toEqual({ origin_resolution: 0, profile_json: 0, transform: 0, bytes_delivered: 0 })
    expect(totals.has('2026-06-01')).toBe(false)
  })

  it('sums daily totals per day for the license daily meters', async () => {
    const { q } = fakeDb({
      rows: [
        { day: '2026-12-29', meter: 'origin_resolution', total: '33' },
        { day: '2026-12-29', meter: 'profile_json', total: '4' },
      ],
    })
    const totals = await dailyTotals(q, ['2026-12-29', '2026-12-28'])
    expect(totals.get('2026-12-29')).toEqual({ origin_resolution: 33, profile_json: 4, transform: 0, bytes_delivered: 0 })
    expect(totals.get('2026-12-28')?.origin_resolution).toBe(0)
  })

  it('returns near-limit licenses with their alert rows attached, and leaves out a row below 80 percent', async () => {
    const plusVolume = DEFAULT_SETTINGS.keyedMonthly.plus
    const { q } = fakeDb(
      {
        rows: [
          { license_id: 'lic-p', tier: 'plus', status: 'active', monthly: String(Math.ceil(plusVolume * 0.8)), daily: '0' },
          { license_id: 'lic-low', tier: 'plus', status: 'active', monthly: '10', daily: '0' },
        ],
      },
      { rows: [] },
      { rows: [{ license_id: 'lic-p', threshold: 80 }] },
    )
    const out = await nearLimitLicenses(q, DEFAULT_SETTINGS, '2026-12-01', '2026-12-29')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ licenseId: 'lic-p', level: 80, alerts: [80] })
  })

  it('caps the CSV export at 10,000 rows and maps counts to numbers', async () => {
    const { q, query } = fakeDb({
      rows: [{ license_id: 'lic-1', tier: 'plus', status: 'active', origin_resolution: '250', profile_json: '0' }],
    })
    const rows = await licensePeriodRows(q, '2026-12-01')
    expect(query.mock.calls[0]![1]).toEqual(['2026-12-01', ['origin_resolution', 'profile_json'], EXPORT_ROW_CAP])
    expect(EXPORT_ROW_CAP).toBe(10_000)
    expect(rows).toEqual([{ license_id: 'lic-1', tier: 'plus', status: 'active', origin_resolution: 250, profile_json: 0 }])
  })

  it('drops history rows with a meter it does not know', async () => {
    const { q } = fakeDb({
      rows: [
        { period: '2026-12-01', meter: 'origin_resolution', count: '3' },
        { period: '2026-12-01', meter: 'surprise', count: '9' },
      ],
    })
    expect(await licenseMonthlyHistory(q, 'lic-1')).toEqual([{ period: '2026-12-01', meter: 'origin_resolution', count: 3 }])
  })
})
