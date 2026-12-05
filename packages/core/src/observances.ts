/**
 * Cultural and religious observances (#218 slice 4). These follow lunar or lunisolar calendars, so no simple rule gives
 * their dates. Each one is a checked table of start dates instead, one table per observance with its source. They are
 * not tied to a country: the holidays page offers them as an opt-in group next to any country's list.
 *
 * Rules for the tables:
 * - A date goes in only when the sources named beside the table gave it on the date in `checked`.
 *   A year we could not confirm is left out, and `observanceOccurrences` returns nothing for it.
 * - Dates are calendar dates. The owner's time zone decides when the day starts, as for every holiday.
 * - Each entry is one day (the main day). Owners widen it with "days before" and "days after".
 * - Ids carry the `obs-` prefix so they never collide with a country holiday id from the date-holidays library, which
 *   derives ids from English names (see packages/core/src/holiday-data.ts).
 *
 * The dates are facts we looked up ourselves. Nothing here is copied from the date-holidays data.
 */
import type { HolidayOccurrence } from './holidays.js'

export interface ObservanceTable {
  id: string
  name: string
  /** Which day the table lists and which calendar or authority sets it. */
  convention: string
  /** The pages the dates were checked against. */
  sources: string[]
  /** The date the sources were read (YYYY-MM-DD). */
  checked: string
  /** Start dates, ascending. A Gregorian year can hold two (Islamic dates move about 11 days a year). */
  dates: readonly string[]
}

export const OBSERVANCE_PREFIX = 'obs-'

export const OBSERVANCES: readonly ObservanceTable[] = [
  {
    id: 'obs-lunar-new-year',
    name: 'Lunar New Year',
    convention: 'First day of the first month of the Chinese calendar, as published by the Hong Kong Observatory (Beijing time). Vietnam (UTC+7) can differ by a day in some years.',
    // One text file per year, T2026e.txt to T2035e.txt, linked from this index. Each row "YYYY/M/D 1st Lunar Month" is the date used.
    // Node Intl (chinese calendar, ICU 78.2) gives 2027-02-07 and 2030-02-02 instead. The Observatory is the authority, so its dates are used.
    sources: ['https://www.hko.gov.hk/en/gts/time/conversion1_text.htm', 'https://www.hko.gov.hk/en/gts/time/calendar/text/files/T2026e.txt'],
    checked: '2026-12-04',
    dates: ['2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23', '2032-02-11', '2033-01-31', '2034-02-19', '2035-02-08'],
  },
  {
    id: 'obs-diwali',
    name: 'Diwali',
    convention: 'Lakshmi Puja day for New Delhi. Some states, mainly in the south, mark Deepavali a day earlier.',
    // Both sources agree on every year listed. Drik Panchang serves years up to 2031 only, and timeanddate lists the same range,
    // so 2032 to 2035 are left out until a source covers them.
    sources: ['https://www.drikpanchang.com/diwali/diwali-puja-calendar.html?year=2026&geoname-id=1261481', 'https://www.timeanddate.com/holidays/india/diwali'],
    checked: '2026-12-04',
    dates: ['2026-11-08', '2027-10-29', '2028-10-17', '2029-11-05', '2030-10-26', '2031-11-14'],
  },
  {
    id: 'obs-eid-al-fitr',
    name: 'Eid al-Fitr',
    convention: 'First day of Shawwal as observed in Saudi Arabia. The date depends on the moon sighting and can differ by a day elsewhere.',
    // Only 2026 is confirmed by two sources: timeanddate (observed date) and the Umm al-Qura calendar as Node computes it (Intl islamic-umalqura, ICU 78.2). For 2027 to 2031 the Umm al-Qura calendar (ICU islamic-umalqura)
    // and timeanddate's tentative Saudi dates disagree by one day, so those years are left out. 2032 to 2035 have no second source.
    sources: ['https://www.timeanddate.com/holidays/saudi-arabia/eid-al-fitr'],
    checked: '2026-12-04',
    dates: ['2026-03-20'],
  },
  {
    id: 'obs-eid-al-adha',
    name: 'Eid al-Adha',
    convention: '10 Dhu al-Hijjah as observed in Saudi Arabia (Umm al-Qura calendar). The date depends on the moon sighting and can differ by a day elsewhere.',
    // Each year listed matches both timeanddate's Saudi table and the Umm al-Qura calendar as Node computes it (Intl islamic-umalqura, ICU 78.2). The official Umm al-Qura site (ummulqura.org.sa) could not be read by a script.
    // 2032 to 2035 have only the calculated calendar as a source, so they are left out.
    sources: ['https://www.timeanddate.com/holidays/saudi-arabia/eid-al-adha'],
    checked: '2026-12-04',
    dates: ['2026-05-27', '2027-05-16', '2028-05-05', '2029-04-24', '2030-04-13', '2031-04-02'],
  },
]

const byId = new Map(OBSERVANCES.map((o) => [o.id, o]))

export function isObservanceId(id: string): boolean {
  return byId.has(id)
}

export function observanceById(id: string): ObservanceTable | undefined {
  return byId.get(id)
}

/** The occurrences of observance `id` that start in `year`. Empty for an unknown id or a year outside its table. */
export function observanceOccurrences(id: string, year: number): HolidayOccurrence[] {
  const t = byId.get(id)
  if (!t) return []
  const prefix = `${year}-`
  return t.dates.filter((d) => d.startsWith(prefix)).map((start) => ({ start, days: 1 }))
}

/** The first and last year a table covers. */
export function observanceYears(id: string): { first: number; last: number } | null {
  const t = byId.get(id)
  if (!t || t.dates.length === 0) return null
  return { first: Number(t.dates[0]!.slice(0, 4)), last: Number(t.dates[t.dates.length - 1]!.slice(0, 4)) }
}
