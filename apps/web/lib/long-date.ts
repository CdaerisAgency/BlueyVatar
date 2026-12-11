/**
 * A long date such as "Monday, December 25, 2028". A YYYY-MM-DD string is read as noon UTC and a Date is formatted in UTC,
 * so the calendar day never shifts. The weekday is off by default; `year` is on by default.
 */
export function longDate(date: string | Date, options: { weekday?: boolean; year?: boolean } = {}): string {
  const { weekday = false, year = true } = options
  const d = typeof date === 'string' ? new Date(`${date}T12:00:00Z`) : date
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: weekday ? 'long' : undefined, year: year ? 'numeric' : undefined, month: 'long', day: 'numeric' })
}
