import { includedVolume } from '@blueyvatar/core'
import { DEFAULT_SETTINGS, type SiteSettings } from '@blueyvatar/core/settings'

/**
 * Caps and alert levels for the usage pages. The caps come from `includedVolume`, which reads the admin settings
 * (site_settings) and so matches what the delivery service enforces and alerts on.
 */

export type Basis = 'month' | 'day'

export interface UsageLimit {
  basis: Basis
  volume: number
}

/** The cap a tier's origin_resolution usage is compared against. Null when the tier has no fixed cap (Enterprise). */
export function limitFor(tier: string, settings: SiteSettings = DEFAULT_SETTINGS): UsageLimit | null {
  const inc = includedVolume(tier, settings)
  if (inc.volume === null || inc.per === null || inc.volume <= 0) return null
  return { basis: inc.per, volume: inc.volume }
}

export type AlertThreshold = 80 | 100

/**
 * The highest alert threshold a count has reached, or null below 80 percent. Integer math avoids float edges:
 * 80 percent is count * 5 >= volume * 4.
 */
export function thresholdReached(count: number, limit: UsageLimit): AlertThreshold | null {
  if (count >= limit.volume) return 100
  if (count * 5 >= limit.volume * 4) return 80
  return null
}

export function percentOf(count: number, limit: UsageLimit): number {
  return (count / limit.volume) * 100
}

/** Smallest count that reaches `threshold` percent of the cap. Used to narrow near-limit queries in SQL. */
export function floorFor(limit: UsageLimit, threshold: AlertThreshold): number {
  return Math.ceil((limit.volume * threshold) / 100)
}

export interface LicenseUsage {
  licenseId: string
  tier: string
  status: string
  monthly: number
  daily: number
  alerts: AlertThreshold[]
}

export interface NearLimit extends LicenseUsage {
  limit: UsageLimit
  used: number
  level: AlertThreshold
  percent: number
}

/**
 * Licenses at or above 80 percent of their cap. Free is measured on today's count, paid tiers on the month's.
 * Enterprise has no cap and is left out. Sorted by percent, highest first, then by license ID.
 */
export function nearLimit(rows: readonly LicenseUsage[], settings: SiteSettings = DEFAULT_SETTINGS): NearLimit[] {
  const out: NearLimit[] = []
  for (const row of rows) {
    const limit = limitFor(row.tier, settings)
    if (!limit) continue
    const used = limit.basis === 'month' ? row.monthly : row.daily
    const level = thresholdReached(used, limit)
    if (level === null) continue
    out.push({ ...row, limit, used, level, percent: percentOf(used, limit) })
  }
  return out.sort((a, b) => b.percent - a.percent || (a.licenseId < b.licenseId ? -1 : a.licenseId > b.licenseId ? 1 : 0))
}
