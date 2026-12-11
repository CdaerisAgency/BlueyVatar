'use server'

import { headers } from 'next/headers'
import { currentDid } from '../../lib/auth'
import { getPool } from '../../lib/store'
import { clientIp, hashSubject } from '../../lib/rate-limit'
import { saltSecret } from '@blueyvatar/core/hash'
import { submitReport } from '../../lib/reports'
import { runReport, type ReportState } from '../../lib/report-form'
import { reportError } from '../../lib/obs'

/** Requires a signed-in account, checked here and not only in the form. Errors are logged without the form values, so reporter contact never reaches logs. */
export async function submitReportAction(_prev: ReportState, form: FormData): Promise<ReportState> {
  const pool = getPool()
  const ip = clientIp(await headers())
  return runReport(form, {
    reporterDid: await currentDid(),
    available: pool !== null,
    submit: async (input) => {
      const res = await submitReport(pool!, input, hashSubject(ip, saltSecret()))
      return res.ok ? 'sent' : 'limited'
    },
    report: (err) => reportError('report submit failed', err),
  })
}
