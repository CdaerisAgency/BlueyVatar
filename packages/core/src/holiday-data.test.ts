import { describe, expect, it } from 'vitest'
import { activeEntry } from './schedule.js'
import { holidayLookup, resolveHoliday } from './holidays.js'
import { countryNames, hasCountry, hasRegion, holidayId, holidaysOf, nextOccurrence, observancesOf, occurrenceSource, regionsOf } from './holiday-data.js'

describe('holiday data from date-holidays', () => {
  it('lists countries and regions', () => {
    expect(hasCountry('US')).toBe(true)
    expect(hasCountry('ZZ')).toBe(false)
    expect(countryNames().CA).toBe('Canada')
    expect(regionsOf('CA').ON).toBe('Ontario')
    expect(hasRegion('CA', 'ON')).toBe(true)
    expect(hasRegion('CA', 'XX')).toBe(false)
    expect(hasRegion('CA', '')).toBe(true)
  })
  it('US Thanksgiving 2026 is November 26', () => {
    const t = holidaysOf('US', '', 2026).find((h) => h.id === 'thanksgiving-day')
    expect(t).toMatchObject({ start: '2026-11-26', days: 1, type: 'public', popular: false })
  })
  it('Canada Victoria Day 2026 is May 18 (Ontario), not in the federal list', () => {
    expect(holidaysOf('CA', 'ON', 2026).find((h) => h.id === 'victoria-day')?.start).toBe('2026-05-18')
    expect(holidaysOf('CA', '', 2026).some((h) => h.id === 'victoria-day')).toBe(false)
  })
  it('marks observances and optional days as popular, and skips substitute days', () => {
    const us = holidaysOf('US', '', 2026)
    expect(us.find((h) => h.id === 'halloween')).toMatchObject({ popular: true, type: 'observance', start: '2026-10-31' })
    expect(us.find((h) => h.id === 'christmas-eve')?.popular).toBe(true)
    expect(us.some((h) => /substitute/.test(h.name))).toBe(false)
    expect(us.find((h) => h.id === 'independence-day')?.start).toBe('2026-07-04')
  })
  it('another country works too (UK Boxing Day, France Bastille Day)', () => {
    expect(holidaysOf('GB', '', 2026).find((h) => h.id === 'boxing-day')?.start).toBe('2026-12-26')
    expect(holidaysOf('FR', '', 2026).some((h) => h.start === '2026-07-14')).toBe(true)
  })
  it('makes stable ids', () => {
    expect(holidayId('Thanksgiving Day')).toBe('thanksgiving-day')
    expect(holidayId('Valentine’s Day')).toBe('valentine-s-day')
    expect(holidayId('  !!  ')).toBe('')
  })
  it('finds the next occurrence, across New Year', () => {
    expect(nextOccurrence('US', '', 'thanksgiving-day', '2026-11-27')).toEqual({ start: '2027-11-25', days: 1 })
    expect(nextOccurrence('US', '', 'nope', '2026-01-01')).toBeNull()
  })
  it('resolves a window with the owner zone', () => {
    const src = occurrenceSource('US', '')
    const picks = [{ id: 'thanksgiving-day', image: 'turkey', daysBefore: 2, daysAfter: 1 }]
    expect(resolveHoliday(picks, src, '2026-11-23')).toBeNull()
    expect(resolveHoliday(picks, src, '2026-11-24')?.image).toBe('turkey')
    expect(resolveHoliday(picks, src, '2026-11-27')?.image).toBe('turkey')
    expect(resolveHoliday(picks, src, '2026-11-28')).toBeNull()
    const lookup = holidayLookup({ country: 'US', region: '', picks: [{ ...picks[0]!, daysBefore: 0, daysAfter: 0 }] }, src)
    // 2026-11-26T03:00Z is still Nov 25 in Los Angeles, already Nov 26 in Auckland.
    const t = new Date('2026-11-26T03:00:00Z')
    expect(activeEntry({ dates: [], weekly: [] }, 'America/Los_Angeles', t, { holiday: lookup })).toBeNull()
    expect(activeEntry({ dates: [], weekly: [] }, 'Pacific/Auckland', t, { holiday: lookup })?.image).toBe('turkey')
  })
})

/**
 * Australia comes from date-holidays like every other country. These checks pin the library against official lists, so
 * a library upgrade that changes a date fails here. Statewide days only: local days (Northern Territory show days, the
 * Brisbane-only Royal Queensland Show) are not in the library.
 */
describe('Australia, checked against official lists', () => {
  const dates = (region: string, year: number) =>
    holidaysOf('AU', region, year)
      .filter((h) => h.type === 'public' || h.type === 'bank')
      .map((h) => h.start)
      .sort()

  it('lists all eight states and territories', () => {
    expect(Object.keys(regionsOf('AU')).sort()).toEqual(['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'])
  })

  // Source: data.gov.au "Australian Public Holidays 2025" (Australian Government, one row per jurisdiction):
  // https://data.gov.au/data/dataset/b1bc6077-dadd-4f61-9f8c-002ab2cdff10/resource/4d4d744b-50ed-45b9-ae77-760bc478ad75/download/australian_public_holidays_2025.csv
  // The library leaves out substitute days (we use the holiday's own date), so those rows are not pinned here.
  it('2025 matches data.gov.au for every jurisdiction', () => {
    expect(dates('ACT', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-03-10', '2025-04-18', '2025-04-19', '2025-04-20', '2025-04-21', '2025-04-25', '2025-06-02', '2025-06-09', '2025-10-06', '2025-12-25', '2025-12-26'])
    expect(dates('NSW', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-04-18', '2025-04-19', '2025-04-20', '2025-04-21', '2025-04-25', '2025-06-09', '2025-08-04', '2025-10-06', '2025-12-25', '2025-12-26'])
    expect(dates('QLD', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-04-18', '2025-04-19', '2025-04-20', '2025-04-21', '2025-04-25', '2025-05-05', '2025-10-06', '2025-12-24', '2025-12-25', '2025-12-26'])
    expect(dates('WA', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-03-03', '2025-04-18', '2025-04-20', '2025-04-21', '2025-04-25', '2025-06-02', '2025-09-29', '2025-12-25', '2025-12-26'])
    // The official NT rows also hold four local show days, which the library does not list.
    expect(dates('NT', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-04-18', '2025-04-19', '2025-04-20', '2025-04-21', '2025-04-25', '2025-05-05', '2025-06-09', '2025-08-04', '2025-12-24', '2025-12-25', '2025-12-26', '2025-12-31'])
    expect(dates('SA', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-03-10', '2025-04-18', '2025-04-19', '2025-04-20', '2025-04-21', '2025-04-25', '2025-06-09', '2025-10-06', '2025-12-24', '2025-12-25', '2025-12-26', '2025-12-31'])
    // Easter Tuesday (2025-04-22) is in the official rows too; the library types it optional (see below).
    expect(dates('TAS', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-03-10', '2025-04-18', '2025-04-21', '2025-04-25', '2025-06-09', '2025-12-25', '2025-12-26'])
    // The official row for the Friday before the AFL Grand Final has no date (set each year); the library gives 2025-09-26.
    expect(dates('VIC', 2025)).toEqual(['2025-01-01', '2025-01-27', '2025-03-10', '2025-04-18', '2025-04-19', '2025-04-20', '2025-04-21', '2025-04-25', '2025-06-09', '2025-09-26', '2025-11-04', '2025-12-25', '2025-12-26'])
  })

  it('2025 state-only days match data.gov.au', () => {
    const on = (region: string, id: string) => holidaysOf('AU', region, 2025).find((h) => h.id === id)?.start
    expect(on('ACT', 'canberra-day')).toBe('2025-03-10')
    expect(on('ACT', 'reconciliation-day')).toBe('2025-06-02')
    expect(on('NT', 'picnic-day')).toBe('2025-08-04')
    expect(on('NT', 'may-day')).toBe('2025-05-05')
    expect(on('SA', 'adelaide-cup-day')).toBe('2025-03-10')
    expect(on('SA', 'proclamation-day')).toBe('2025-12-26')
    expect(on('TAS', 'eight-hours-day')).toBe('2025-03-10')
    expect(on('VIC', 'melbourne-cup')).toBe('2025-11-04')
    expect(on('VIC', 'labour-day')).toBe('2025-03-10')
    expect(on('WA', 'western-australia-day')).toBe('2025-06-02')
    // Easter Tuesday is for the Tasmanian public service only; the library types it optional, so it shows as popular.
    expect(holidaysOf('AU', 'TAS', 2025).find((h) => h.id === 'easter-tuesday')).toMatchObject({ start: '2025-04-22', popular: true })
  })

  // Source: NSW Government, https://www.nsw.gov.au/about-nsw/public-holidays (2026 table; the August Bank Holiday is not a public holiday)
  it('2026 New South Wales matches nsw.gov.au', () => {
    expect(dates('NSW', 2026)).toEqual(['2026-01-01', '2026-01-26', '2026-04-03', '2026-04-04', '2026-04-05', '2026-04-06', '2026-04-25', '2026-06-08', '2026-08-03', '2026-10-05', '2026-12-25', '2026-12-26'])
    expect(holidaysOf('AU', 'NSW', 2026).find((h) => h.id === 'bank-holiday')).toMatchObject({ type: 'bank', start: '2026-08-03' })
  })

  // Source: Queensland Government, https://www.qld.gov.au/recreation/travel/holidays/public (2026 table)
  it('2026 Queensland matches qld.gov.au', () => {
    expect(dates('QLD', 2026)).toEqual(['2026-01-01', '2026-01-26', '2026-04-03', '2026-04-04', '2026-04-05', '2026-04-06', '2026-04-25', '2026-05-04', '2026-10-05', '2026-12-24', '2026-12-25', '2026-12-26'])
  })
})

describe('cultural and religious observances', () => {
  it('are in every country source, and only for confirmed years', () => {
    for (const [country, region] of [['AU', 'VIC'], ['US', ''], ['GB', '']] as const) {
      const src = occurrenceSource(country, region)
      expect(src('obs-lunar-new-year', 2027)).toEqual([{ start: '2027-02-06', days: 1 }])
      expect(src('obs-diwali', 2031)).toEqual([{ start: '2031-11-14', days: 1 }])
      expect(src('obs-diwali', 2032)).toEqual([])
    }
    expect(nextOccurrence('AU', '', 'obs-eid-al-adha', '2026-12-04')).toEqual({ start: '2027-05-16', days: 1 })
    expect(nextOccurrence('AU', '', 'obs-eid-al-fitr', '2026-12-04')).toBeNull()
  })
  it('never share an id with a library holiday', () => {
    const obs = new Set(observancesOf(2027).map((h) => h.id))
    expect(obs.size).toBe(3)
    // Singapore and Malaysia list these festivals themselves, under their own ids, so both entries can show.
    for (const c of ['AU', 'US', 'CA', 'GB', 'IN', 'FR', 'DE', 'NZ', 'SG', 'MY']) {
      const list = holidaysOf(c, '', 2027)
      expect(list.length).toBeGreaterThan(0)
      for (const h of list) expect(obs.has(h.id)).toBe(false)
    }
    expect(holidaysOf('SG', '', 2027).find((h) => h.id === 'deepavali')?.start).toBe('2027-10-28')
  })
  it('list as observances with a name and one day', () => {
    expect(observancesOf(2027).map((h) => [h.id, h.name, h.start, h.days, h.type])).toEqual([
      ['obs-lunar-new-year', 'Lunar New Year', '2027-02-06', 1, 'observance'],
      ['obs-diwali', 'Diwali', '2027-10-29', 1, 'observance'],
      ['obs-eid-al-adha', 'Eid al-Adha', '2027-05-16', 1, 'observance'],
    ])
    expect(observancesOf(2036)).toEqual([])
  })
})
