import { periodStartOf } from '@blueyvatar/core'

/** Calendar helpers for the usage pages. Every date is UTC, matching the counters (usage_counters.period_start, usage_daily.day). */

const PERIOD_RE = /^(\d{4})-(\d{2})$/

/**
 * The YYYY-MM-01 start of the month that a `?period=YYYY-MM` value names. Null when the value is missing, malformed,
 * not a real month, or later than the current UTC month.
 */
export function parsePeriod(raw: unknown, now: Date): string | null {
  if (typeof raw !== 'string') return null
  const m = PERIOD_RE.exec(raw)
  if (!m) return null
  const month = Number(m[2])
  if (month < 1 || month > 12) return null
  const start = `${m[1]}-${m[2]}-01`
  // Both sides are YYYY-MM-01, so string order is date order.
  return start > periodStartOf(now) ? null : start
}

/** The month `months` away from a YYYY-MM-01 start (negative goes back), as YYYY-MM-01. */
export function shiftPeriod(periodStart: string, months: number): string {
  const [y, m] = periodStart.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + months, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/** The `count` months ending with the one that holds `now`, newest first, as YYYY-MM-01 starts. */
export function monthOptions(now: Date, count: number): string[] {
  const current = periodStartOf(now)
  return Array.from({ length: count }, (_, i) => shiftPeriod(current, -i))
}

/** The `count` UTC days ending today, newest first, as YYYY-MM-DD. */
export function lastUtcDays(now: Date, count: number): string[] {
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10))
  }
  return out
}
