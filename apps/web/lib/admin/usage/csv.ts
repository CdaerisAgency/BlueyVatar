import { includedVolume } from '@blueyvatar/core'
import { DEFAULT_SETTINGS, type SiteSettings } from '@blueyvatar/core/settings'

/** Most rows one export returns. The SQL LIMIT and this constant are the same number. */
export const EXPORT_ROW_CAP = 10_000

export const EXPORT_HEADER = [
  'license_id',
  'tier',
  'status',
  'period',
  'origin_resolution',
  'profile_json',
  'included_volume',
  'included_per',
] as const

export interface LicensePeriodRow {
  license_id: string
  tier: string
  status: string
  origin_resolution: number
  profile_json: number
}

/**
 * One CSV cell. A value that starts with = + - @ tab or CR is prefixed with an apostrophe so spreadsheet apps show it as
 * text, not as a formula. Cells with commas, quotes, or line breaks are quoted.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return ''
  let s = String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function csvLine(cells: readonly (string | number | null)[]): string {
  return cells.map(csvCell).join(',')
}

/** The export body: a header line, then one line per license, with the tier's included volume at the time of export. */
export function licenseCsv(period: string, rows: readonly LicensePeriodRow[], settings: SiteSettings = DEFAULT_SETTINGS): string {
  const lines = [csvLine(EXPORT_HEADER)]
  for (const r of rows) {
    const inc = includedVolume(r.tier, settings)
    lines.push(csvLine([r.license_id, r.tier, r.status, period, r.origin_resolution, r.profile_json, inc.volume, inc.per]))
  }
  return `${lines.join('\r\n')}\r\n`
}
