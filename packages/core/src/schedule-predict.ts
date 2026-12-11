import { liveHolidayData } from './holiday-data.js'
import { holidayLookup, parseHolidaySettings } from './holidays.js'
import { activeEntryForDate, isValidTimeZone, localDate, parseSchedule } from './schedule.js'

export interface CalendarRow {
  did: string
  schedule: unknown
  holidays: unknown
  timezone: string
  next_change_at: Date
  applied_image: string | null
  applied_default: string | null
  prev_default: string | null
  prev_look_source: string | null
  frame_image_rkey: string | null
  away_image_rkey: string | null
  away_state: string | null
  away_end_at: Date | null
  default_rkey: string | null
  rkeys: string[] | null
}

/** The holiday data predictCalendar reads (ScheduleDeps.holidays in the web app). Tests can pass a fake. */
export type HolidayOccurrences = Pick<typeof liveHolidayData, 'occurrences'>

/**
 * The image the calendar tick will make the default at `next_change_at`, mirroring tickSchedule and holidayHook in
 * apps/web/lib/schedule/flow.ts: a date entry, then a picked holiday, then a weekly entry. Null when nothing will
 * change or the new default cannot be known in advance.
 */
export function predictCalendar(row: CalendarRow, holidayData: HolidayOccurrences = liveHolidayData): string | null {
  const at = row.next_change_at
  if (!isValidTimeZone(row.timezone)) return null
  // Out-of-office still on at the flip: the tick waits.
  if (row.away_state === 'active' && row.away_end_at && row.away_end_at > at) return null
  const date = localDate(at, row.timezone)
  const schedule = parseSchedule(row.schedule)
  // Same hook as holidayHook in the web app: none without a country or picks.
  const h = parseHolidaySettings(row.holidays)
  const holiday = h.country && h.picks.length > 0 ? holidayLookup(h, holidayData.occurrences(h.country, h.region)) : undefined
  const rkeys = new Set(row.rkeys ?? [])
  const isRender = (k: string) => k === row.frame_image_rkey || k === row.away_image_rkey
  const entry = activeEntryForDate(schedule, date, { holiday })
  const desired = entry && rkeys.has(entry.image) && !isRender(entry.image) ? entry.image : null
  if (desired === row.applied_image) return null
  if (desired) {
    // A frame or filter look in force is re-rendered from the new image at flip time.
    if (row.frame_image_rkey && row.default_rkey === row.frame_image_rkey) return null
    return desired === row.default_rkey ? null : desired
  }
  // Restore: only when the calendar's image is still the default and no look has to be re-rendered.
  if (!row.applied_default || row.default_rkey !== row.applied_default) return null
  if (row.prev_look_source && row.frame_image_rkey) return null
  const back = row.prev_default
  return back && rkeys.has(back) && back !== row.default_rkey ? back : null
}
