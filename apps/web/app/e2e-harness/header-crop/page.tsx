import { notFound } from 'next/navigation'
import HeaderCropper from '../../account/profile/HeaderCropper'
import HeaderReport from './HeaderReport'

export const metadata = { title: 'Header crop harness' }

export const dynamic = 'force-dynamic'

/**
 * Browser-test harness for the header drag cropper (issue #289). The real profile page needs a signed-in Plus account
 * and a PDS, which the e2e server does not have. This page exists only when E2E_HARNESS=1 (set by playwright.config.ts)
 * and is a 404 otherwise.
 */
export default function Page() {
  if (process.env.E2E_HARNESS !== '1') notFound()
  return (
    <main>
      <h1>Header crop harness</h1>
      <HeaderReport>
        <HeaderCropper />
      </HeaderReport>
    </main>
  )
}
