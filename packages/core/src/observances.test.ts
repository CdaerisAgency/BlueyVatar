import { describe, expect, it } from 'vitest'
import { OBSERVANCES, OBSERVANCE_PREFIX, isObservanceId, observanceById, observanceOccurrences, observanceYears } from './observances.js'
import { resolveHoliday } from './holidays.js'

const DATE = /^\d{4}-\d{2}-\d{2}$/

describe('observance tables', () => {
  it('have unique prefixed ids, a source, and sorted real dates', () => {
    expect(new Set(OBSERVANCES.map((o) => o.id)).size).toBe(OBSERVANCES.length)
    for (const o of OBSERVANCES) {
      expect(o.id.startsWith(OBSERVANCE_PREFIX)).toBe(true)
      expect(o.id.length).toBeLessThanOrEqual(64)
      expect(o.sources.length).toBeGreaterThan(0)
      for (const s of o.sources) expect(s).toMatch(/^https:\/\//)
      expect(o.checked).toMatch(DATE)
      expect([...o.dates].sort()).toEqual([...o.dates])
      for (const d of o.dates) {
        expect(d).toMatch(DATE)
        expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d)
      }
    }
  })
  it('knows its ids', () => {
    expect(isObservanceId('obs-diwali')).toBe(true)
    expect(isObservanceId('diwali')).toBe(false)
    expect(observanceById('obs-eid-al-adha')?.name).toBe('Eid al-Adha')
    expect(observanceOccurrences('obs-nope', 2027)).toEqual([])
    expect(observanceYears('obs-nope')).toBeNull()
  })
})

// Each case: first year, last year, the date in each, and the years just outside, which return nothing.
const bounds: [string, number, string, number, string][] = [
  ['obs-lunar-new-year', 2026, '2026-02-17', 2035, '2035-02-08'],
  ['obs-diwali', 2026, '2026-11-08', 2031, '2031-11-14'],
  ['obs-eid-al-fitr', 2026, '2026-03-20', 2026, '2026-03-20'],
  ['obs-eid-al-adha', 2026, '2026-05-27', 2031, '2031-04-02'],
]

describe.each(bounds)('%s table boundaries', (id, first, firstDate, last, lastDate) => {
  it('covers its first and last year', () => {
    expect(observanceYears(id)).toEqual({ first, last })
    expect(observanceOccurrences(id, first)[0]).toEqual({ start: firstDate, days: 1 })
    expect(observanceOccurrences(id, last).at(-1)).toEqual({ start: lastDate, days: 1 })
  })
  it('returns nothing outside its range', () => {
    expect(observanceOccurrences(id, first - 1)).toEqual([])
    expect(observanceOccurrences(id, last + 1)).toEqual([])
  })
})

describe('observance dates checked against the sources', () => {
  it('Lunar New Year follows the Hong Kong Observatory where Node Intl differs (2027, 2030)', () => {
    expect(observanceOccurrences('obs-lunar-new-year', 2027)).toEqual([{ start: '2027-02-06', days: 1 }])
    expect(observanceOccurrences('obs-lunar-new-year', 2030)).toEqual([{ start: '2030-02-03', days: 1 }])
    expect(OBSERVANCES.find((o) => o.id === 'obs-lunar-new-year')!.dates).toHaveLength(10)
  })
  it('Diwali every year 2026 to 2031', () => {
    expect(OBSERVANCES.find((o) => o.id === 'obs-diwali')!.dates).toEqual(['2026-11-08', '2027-10-29', '2028-10-17', '2029-11-05', '2030-10-26', '2031-11-14'])
  })
  it('Eid al-Fitr leaves out the years whose sources disagree', () => {
    for (const y of [2027, 2028, 2029, 2030, 2031, 2035]) expect(observanceOccurrences('obs-eid-al-fitr', y)).toEqual([])
  })
  it('Eid al-Adha every year 2026 to 2031', () => {
    expect(OBSERVANCES.find((o) => o.id === 'obs-eid-al-adha')!.dates).toEqual(['2026-05-27', '2027-05-16', '2028-05-05', '2029-04-24', '2030-04-13', '2031-04-02'])
  })
  it('works as an occurrence source for the resolver', () => {
    const picks = [{ id: 'obs-diwali', image: 'lamp', daysBefore: 1, daysAfter: 1 }]
    expect(resolveHoliday(picks, observanceOccurrences, '2027-10-27')).toBeNull()
    expect(resolveHoliday(picks, observanceOccurrences, '2027-10-28')?.image).toBe('lamp')
    expect(resolveHoliday(picks, observanceOccurrences, '2027-10-30')?.image).toBe('lamp')
    expect(resolveHoliday(picks, observanceOccurrences, '2027-10-31')).toBeNull()
    // Past the end of the table nothing applies.
    expect(resolveHoliday(picks, observanceOccurrences, '2032-11-02')).toBeNull()
  })
})
