import type pg from 'pg'
import { parseSettings, type SiteSettings } from '@blueyvatar/core/settings'
import { listSettingRows } from '../../setting-rows'
import { EXPORT_ROW_CAP, type LicensePeriodRow } from './csv'
import { floorFor, limitFor, nearLimit, type AlertThreshold, type LicenseUsage, type NearLimit } from './limits'

/**
 * Read-only queries for the usage pages. Every statement is parameterized and capped with LIMIT.
 * Sources: usage_counters (license, monthly), usage_daily (license, daily), usage_alerts,
 * service_usage_counters (DID, monthly), profile_view_counters (DID, daily), licenses, site_settings.
 * Counts are read from counters, not request logs. Delivery batches counter writes, so recent counts can lag.
 */

export type Q = Pick<pg.Pool, 'query'>

/** Meters written per license. transform and bytes_delivered are only written per DID (see SERVICE_METERS). */
export const LICENSE_METERS = ['origin_resolution', 'profile_json'] as const
/** Meters written per DID in service_usage_counters. */
export const SERVICE_METERS = ['transform', 'bytes_delivered'] as const
export type LicenseMeter = (typeof LICENSE_METERS)[number]
export type ServiceMeter = (typeof SERVICE_METERS)[number]
export type Meter = LicenseMeter | ServiceMeter
export type Counts = Record<Meter, number>

const METERS: readonly Meter[] = [...LICENSE_METERS, ...SERVICE_METERS]
const isMeter = (v: string): v is Meter => (METERS as readonly string[]).includes(v)

/** Rows for "top N" tables. Clamped to 1..100 so a bad caller cannot ask for an unbounded result. */
export const TOP_N = 20
export const MAX_LIST = 100
const NEAR_LIMIT_CAP = 500
const HISTORY_CAP = 100

export const clampLimit = (n: number, max = MAX_LIST): number => Math.min(Math.max(1, Math.floor(n)), max)

export const zeroCounts = (): Counts => ({ origin_resolution: 0, profile_json: 0, transform: 0, bytes_delivered: 0 })

export function currentSettings(q: Q): Promise<SiteSettings> {
  return listSettingRows(q).then((rows) => parseSettings(rows).settings)
}

/** Sums per period (monthly meters) for the periods given, from both monthly tables. Missing meters read as 0. */
export async function monthTotals(q: Q, periods: readonly string[]): Promise<Map<string, Counts>> {
  const out = new Map(periods.map((p) => [p, zeroCounts()]))
  const { rows } = await q.query<{ period: string; meter: string; total: string }>(
    `SELECT period_start::text AS period, meter, SUM(count)::text AS total
       FROM usage_counters
      WHERE period_start = ANY($1::date[]) AND meter = ANY($2::text[])
      GROUP BY period_start, meter
     UNION ALL
     SELECT period_start::text AS period, meter, SUM(count)::text AS total
       FROM service_usage_counters
      WHERE period_start = ANY($1::date[]) AND meter = ANY($2::text[])
      GROUP BY period_start, meter`,
    [periods, METERS],
  )
  for (const r of rows) {
    const counts = out.get(r.period)
    if (counts && isMeter(r.meter)) counts[r.meter] = Number(r.total)
  }
  return out
}

/** Per-day totals for the license daily meters (usage_daily) over the days given. */
export async function dailyTotals(q: Q, days: readonly string[]): Promise<Map<string, Counts>> {
  const out = new Map(days.map((d) => [d, zeroCounts()]))
  const { rows } = await q.query<{ day: string; meter: string; total: string }>(
    `SELECT day::text AS day, meter, SUM(count)::text AS total
       FROM usage_daily
      WHERE day = ANY($1::date[]) AND meter = ANY($2::text[])
      GROUP BY day, meter`,
    [days, LICENSE_METERS],
  )
  for (const r of rows) {
    const counts = out.get(r.day)
    if (counts && isMeter(r.meter)) counts[r.meter] = Number(r.total)
  }
  return out
}

export interface TopLicense {
  licenseId: string
  tier: string
  status: string
  count: number
}

/** Licenses with the most of one license meter in a month. Parameterized; the meter is checked against the allowlist. */
export async function topLicenses(q: Q, period: string, meter: LicenseMeter, limit = TOP_N): Promise<TopLicense[]> {
  if (!(LICENSE_METERS as readonly string[]).includes(meter)) throw new Error(`not a license meter: ${meter}`)
  const { rows } = await q.query<{ license_id: string; tier: string; status: string; count: string }>(
    `SELECT uc.license_id, l.tier, l.status, uc.count::text AS count
       FROM usage_counters uc
       JOIN licenses l ON l.license_id = uc.license_id
      WHERE uc.period_start = $1::date AND uc.meter = $2
      ORDER BY uc.count DESC, uc.license_id
      LIMIT $3`,
    [period, meter, clampLimit(limit)],
  )
  return rows.map((r) => ({ licenseId: r.license_id, tier: r.tier, status: r.status, count: Number(r.count) }))
}

export interface TopDid {
  did: string
  count: number
}

/** DIDs with the most of one service meter in a month (service_usage_counters). */
export async function topDids(q: Q, period: string, meter: ServiceMeter, limit = TOP_N): Promise<TopDid[]> {
  if (!(SERVICE_METERS as readonly string[]).includes(meter)) throw new Error(`not a service meter: ${meter}`)
  const { rows } = await q.query<{ did: string; count: string }>(
    `SELECT did, count::text AS count
       FROM service_usage_counters
      WHERE period_start = $1::date AND meter = $2
      ORDER BY count DESC, did
      LIMIT $3`,
    [period, meter, clampLimit(limit)],
  )
  return rows.map((r) => ({ did: r.did, count: Number(r.count) }))
}

/**
 * Licenses at or above 80 percent of their cap now: paid tiers on this month's origin_resolution, Free on today's
 * (UTC). Candidates are narrowed in SQL by the 80 percent floor, then classified in JS (see nearLimit).
 */
export async function nearLimitLicenses(
  q: Q,
  settings: SiteSettings,
  periodStart: string,
  today: string,
): Promise<NearLimit[]> {
  const monthly = ['plus', 'business'] as const
  const monthlyFloor = Math.min(...monthly.map((t) => floorFor(limitFor(t, settings)!, 80)))
  const dailyFloor = floorFor(limitFor('free', settings)!, 80)

  const [paid, free] = await Promise.all([
    q.query<{ license_id: string; tier: string; status: string; monthly: string; daily: string }>(
      `SELECT uc.license_id, l.tier, l.status, uc.count::text AS monthly, COALESCE(ud.count, 0)::text AS daily
         FROM usage_counters uc
         JOIN licenses l ON l.license_id = uc.license_id
         LEFT JOIN usage_daily ud ON ud.license_id = uc.license_id AND ud.meter = 'origin_resolution' AND ud.day = $2::date
        WHERE uc.meter = 'origin_resolution' AND uc.period_start = $1::date
          AND l.tier = ANY($3::text[]) AND uc.count >= $4
        ORDER BY uc.count DESC, uc.license_id
        LIMIT $5`,
      [periodStart, today, monthly, monthlyFloor, NEAR_LIMIT_CAP],
    ),
    q.query<{ license_id: string; tier: string; status: string; monthly: string; daily: string }>(
      `SELECT ud.license_id, l.tier, l.status, COALESCE(uc.count, 0)::text AS monthly, ud.count::text AS daily
         FROM usage_daily ud
         JOIN licenses l ON l.license_id = ud.license_id
         LEFT JOIN usage_counters uc ON uc.license_id = ud.license_id AND uc.meter = 'origin_resolution' AND uc.period_start = $1::date
        WHERE ud.meter = 'origin_resolution' AND ud.day = $2::date
          AND l.tier = 'free' AND ud.count >= $3
        ORDER BY ud.count DESC, ud.license_id
        LIMIT $4`,
      [periodStart, today, dailyFloor, NEAR_LIMIT_CAP],
    ),
  ])

  const rows: LicenseUsage[] = [...paid.rows, ...free.rows].map((r) => ({
    licenseId: r.license_id,
    tier: r.tier,
    status: r.status,
    monthly: Number(r.monthly),
    daily: Number(r.daily),
    alerts: [],
  }))
  const flagged = nearLimit(rows, settings)
  if (flagged.length === 0) return flagged

  const { rows: alertRows } = await q.query<{ license_id: string; threshold: number }>(
    `SELECT license_id, threshold
       FROM usage_alerts
      WHERE period_start = $1::date AND license_id = ANY($2::text[])`,
    [periodStart, flagged.map((f) => f.licenseId)],
  )
  const byLicense = new Map<string, AlertThreshold[]>()
  for (const a of alertRows) {
    if (a.threshold !== 80 && a.threshold !== 100) continue
    byLicense.set(a.license_id, [...(byLicense.get(a.license_id) ?? []), a.threshold])
  }
  return flagged.map((f) => ({ ...f, alerts: (byLicense.get(f.licenseId) ?? []).sort((x, y) => x - y) }))
}

export interface LicenseRecord {
  licenseId: string
  owner: string
  tier: string
  status: string
  term: string | null
  graceEndsAt: string | null
  org: boolean
}

export async function licenseRecord(q: Q, licenseId: string): Promise<LicenseRecord | null> {
  const { rows } = await q.query<{
    license_id: string
    owner: string | null
    tier: string
    status: string
    term: string | null
    grace_ends_at: Date | null
    org_id: string | null
  }>(
    `SELECT license_id, owner, tier, status, term, grace_ends_at, org_id
       FROM licenses
      WHERE license_id = $1`,
    [licenseId],
  )
  const r = rows[0]
  if (!r) return null
  return {
    licenseId: r.license_id,
    owner: r.owner ?? '',
    tier: r.tier,
    status: r.status,
    term: r.term,
    graceEndsAt: r.grace_ends_at ? r.grace_ends_at.toISOString() : null,
    org: r.org_id !== null,
  }
}

export interface PeriodCount {
  period: string
  meter: Meter
  count: number
}

/** Monthly counter rows for one license, newest month first. */
export async function licenseMonthlyHistory(q: Q, licenseId: string): Promise<PeriodCount[]> {
  const { rows } = await q.query<{ period: string; meter: string; count: string }>(
    `SELECT period_start::text AS period, meter, count::text AS count
       FROM usage_counters
      WHERE license_id = $1
      ORDER BY period_start DESC, meter
      LIMIT $2`,
    [licenseId, HISTORY_CAP],
  )
  return rows.filter((r) => isMeter(r.meter)).map((r) => ({ period: r.period, meter: r.meter as Meter, count: Number(r.count) }))
}

export interface DayCount {
  day: string
  meter: Meter
  count: number
}

/** Daily counter rows for one license over the days given. */
export async function licenseDailyHistory(q: Q, licenseId: string, days: readonly string[]): Promise<DayCount[]> {
  const { rows } = await q.query<{ day: string; meter: string; count: string }>(
    `SELECT day::text AS day, meter, count::text AS count
       FROM usage_daily
      WHERE license_id = $1 AND day = ANY($2::date[]) AND meter = ANY($3::text[])
      ORDER BY day DESC, meter`,
    [licenseId, days, LICENSE_METERS],
  )
  return rows.filter((r) => isMeter(r.meter)).map((r) => ({ day: r.day, meter: r.meter as Meter, count: Number(r.count) }))
}

export interface AlertRow {
  period: string
  threshold: AlertThreshold
}

export async function licenseAlerts(q: Q, licenseId: string): Promise<AlertRow[]> {
  const { rows } = await q.query<{ period: string; threshold: number }>(
    `SELECT period_start::text AS period, threshold
       FROM usage_alerts
      WHERE license_id = $1
      ORDER BY period_start DESC, threshold
      LIMIT $2`,
    [licenseId, HISTORY_CAP],
  )
  return rows.filter((r): r is { period: string; threshold: AlertThreshold } => r.threshold === 80 || r.threshold === 100)
}

/** Monthly service counters for one DID, newest month first. */
export async function didServiceHistory(q: Q, did: string): Promise<PeriodCount[]> {
  const { rows } = await q.query<{ period: string; meter: string; count: string }>(
    `SELECT period_start::text AS period, meter, count::text AS count
       FROM service_usage_counters
      WHERE did = $1
      ORDER BY period_start DESC, meter
      LIMIT $2`,
    [did, HISTORY_CAP],
  )
  return rows.filter((r) => isMeter(r.meter)).map((r) => ({ period: r.period, meter: r.meter as Meter, count: Number(r.count) }))
}

export interface ProfileDay {
  day: string
  views: number
  jsonCalls: number
}

/** Profile views and JSON calls for one DID over the days given, newest first. */
export async function didProfileDays(q: Q, did: string, days: readonly string[]): Promise<ProfileDay[]> {
  const { rows } = await q.query<{ day: string; views: string; json_calls: string }>(
    `SELECT day::text AS day, views::text AS views, json_calls::text AS json_calls
       FROM profile_view_counters
      WHERE did = $1 AND day = ANY($2::date[])
      ORDER BY day DESC`,
    [did, days],
  )
  return rows.map((r) => ({ day: r.day, views: Number(r.views), jsonCalls: Number(r.json_calls) }))
}

export interface OwnedLicense {
  licenseId: string
  tier: string
  status: string
}

/** Personal (non-org) licenses whose owner is this DID. */
export async function didPersonalLicenses(q: Q, did: string): Promise<OwnedLicense[]> {
  const { rows } = await q.query<{ license_id: string; tier: string; status: string }>(
    `SELECT license_id, tier, status
       FROM licenses
      WHERE owner = $1 AND org_id IS NULL
      ORDER BY created_at, license_id
      LIMIT $2`,
    [did, MAX_LIST],
  )
  return rows.map((r) => ({ licenseId: r.license_id, tier: r.tier, status: r.status }))
}

/**
 * Monthly origin_resolution and profile_json per license for one period, for CSV export. Capped at EXPORT_ROW_CAP.
 * Lists licenses with any usage in the month, ordered by license ID.
 */
export async function licensePeriodRows(q: Q, periodStart: string): Promise<LicensePeriodRow[]> {
  const { rows } = await q.query<{
    license_id: string
    tier: string
    status: string
    origin_resolution: string
    profile_json: string
  }>(
    `SELECT uc.license_id, l.tier, l.status,
            COALESCE(SUM(uc.count) FILTER (WHERE uc.meter = 'origin_resolution'), 0)::text AS origin_resolution,
            COALESCE(SUM(uc.count) FILTER (WHERE uc.meter = 'profile_json'), 0)::text AS profile_json
       FROM usage_counters uc
       JOIN licenses l ON l.license_id = uc.license_id
      WHERE uc.period_start = $1::date AND uc.meter = ANY($2::text[])
      GROUP BY uc.license_id, l.tier, l.status
      ORDER BY uc.license_id
      LIMIT $3`,
    [periodStart, LICENSE_METERS, EXPORT_ROW_CAP],
  )
  return rows.map((r) => ({
    license_id: r.license_id,
    tier: r.tier,
    status: r.status,
    origin_resolution: Number(r.origin_resolution),
    profile_json: Number(r.profile_json),
  }))
}
