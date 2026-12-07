import { normalizeBackgroundColor } from '@blueyvatar/core'
import { PageHeader, PageMain } from '../../../components/Page'
import Link from 'next/link'
import { COPY } from '../../../lib/copy'
import { requireDid } from '../../../lib/auth'
import { loginPath } from '../../../lib/next-path'
import { RepoError, SessionExpiredError, getProfile, repoSession, type ProfileRecord } from '../../../lib/repo'
import { ProfileForm } from './ProfileForm'
import HeaderSection from './HeaderSection'
import { SECTION_IDS } from '../../../lib/profile-limits'
import { ProfileShare } from '../../../components/ProfileShare'
import { repoHandle } from '../../../lib/claims-repo'
import { siteUrl } from '../../../lib/site'
import { SignedInAs } from '../../../components/SignedInAs'

export const metadata = { title: 'Profile' }

const DELIVERY_URL = process.env.DELIVERY_URL ?? 'http://localhost:3001'
const PUBLIC_DELIVERY_URL = process.env.PUBLIC_DELIVERY_URL || DELIVERY_URL


export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ headerError?: string; headerDone?: string }> }) {
  const { headerError, headerDone } = await searchParams
  const did = await requireDid('/account/profile')
  let p: Partial<ProfileRecord> = {}
  let loadError: string | null = null
  let expired = false
  let handle: string | null = null
  try {
    const session = await repoSession(did)
    p = (await getProfile(session))?.value ?? {}
    handle = await repoHandle(session).catch(() => null)
  } catch (err) {
    expired = err instanceof SessionExpiredError
    loadError = err instanceof RepoError ? err.message : 'Could not read your repository.'
  }
  const color = normalizeBackgroundColor(p.backgroundColor)
  return (
    <PageMain>
      <PageHeader title="Profile" intro="Add public details such as your job title and location. Everything on this page is saved in your atproto repository, which any app can read. Wallets and contact details appear on BlueyVatar only when you choose to show them." />
      <SignedInAs did={did} />
      <p>These fields are saved in your repository as com.blueyvatar.profile and are public. Display name and bio stay in your atproto profile.</p>
      <p><Link href="/account#share">{COPY.share.pointer}</Link></p>
      {loadError && <p role="alert" id="profile-load-error">{loadError}</p>}
      {expired && <p><Link href={loginPath('/account/profile')} className="inline-flex min-h-11 items-center">{COPY.session.signInAgain}</Link></p>}
      {loadError === null && (
        <ProfileForm
          hasColor={Boolean(color)}
          initial={{
            jobTitle: p.jobTitle ?? '',
            company: p.company ?? '',
            location: p.location ?? '',
            pronouns: p.pronouns ?? '',
            pronunciation: p.pronunciation ?? '',
            timezone: p.timezone ?? '',
            interests: (p.interests ?? []).join(', '),
            backgroundColor: color ?? '',
            clearBackgroundColor: !color,
            languages: (p.languages ?? []).map((l) => ({ tag: l.tag, primary: l.primary === true })),
            socialLinks: (p.socialLinks ?? []).map((l) => ({ label: l.label ?? '', url: l.url })),
            wallets: (p.wallets ?? []).map((w) => ({ chain: w.chain, address: w.address, label: w.label ?? '', visible: w.visible === true })),
            contact: {
              phone: p.contact?.phone ?? '', phoneShown: p.contact?.phoneShown === true,
              email: p.contact?.email ?? '', emailShown: p.contact?.emailShown === true,
              contactFormUrl: p.contact?.contactFormUrl ?? '', contactFormShown: p.contact?.contactFormShown === true,
              calendarUrl: p.contact?.calendarUrl ?? '', calendarShown: p.contact?.calendarShown === true,
            },
            hiddenSections: SECTION_IDS.filter((s) => (p.hiddenSections ?? []).includes(s)),
          }}
        />
      )}
      {loadError === null && <HeaderSection did={did} header={p.headerImage} error={headerError} done={headerDone} />}
    </PageMain>
  )
}
