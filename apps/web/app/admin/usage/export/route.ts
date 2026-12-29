import { requireAdmin } from '../../../../lib/admin/guard'
import { licenseCsv } from '../../../../lib/admin/usage/csv'
import { parsePeriod } from '../../../../lib/admin/usage/periods'
import { currentSettings, licensePeriodRows } from '../../../../lib/admin/usage/queries'
import { checkLimits, limitedResponse, pgRateStore } from '../../../../lib/rate-limit'

export const dynamic = 'force-dynamic'

const TEXT = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }

export async function GET(req: Request) {
  const { actor, pool } = await requireAdmin()
  const now = new Date()
  const raw = new URL(req.url).searchParams.get('period')
  const parsed = parsePeriod(raw, now)
  if (!parsed) return new Response('Use period=YYYY-MM for a month that is not in the future.', { status: 400, headers: TEXT })

  const gate = await checkLimits(pgRateStore(pool), ['export.did'], { did: actor })
  if (!gate.ok) return limitedResponse(gate.retryAfterSec)

  const settings = await currentSettings(pool)
  const rows = await licensePeriodRows(pool, parsed)
  const body = licenseCsv(parsed, rows, settings)
  const name = `usage-${parsed.slice(0, 7)}.csv`
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  })
}
