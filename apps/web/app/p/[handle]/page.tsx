import { cache } from 'react'
import { applyHiddenSections } from '@blueyvatar/core/profile-sections'
import type { Metadata } from 'next'
import AvatarRing from '../../../components/AvatarRing'
import { siteUrl } from '../../../lib/site'
import { PageMain } from '../../../components/Page'
import { reportError } from '../../../lib/obs'
import { PLATFORM_LABELS } from '@blueyvatar/core/verification'
import { headers } from 'next/headers'
import { resolvePlan } from '../../../lib/plan'
import { recordProfileView } from '../../../lib/profile-views'
import { getPool } from '../../../lib/pool'
import { getDomainStore } from '../../../lib/domain-store'
import { oembedDiscoveryUrl } from '../../../lib/oembed'
import { jsonLdString, personJsonLd, profileCanonical } from '../../../lib/seo'
import { loadPrivateContact } from '../../../lib/public-contact'
import { AVATAR_SIZES, avatarWebpSrcSet, pageAtprotoApps, pageColors, pageAllLinks, pageContactLinks, pageGallery, pageHeader, pageInterests, pageLanguages, pageWallets, profileMetadata, type PublicProfile } from '../../../lib/profile-page'
import { ReportForm } from '../../report/ReportForm'
import { ProfileShare } from '../../../components/ProfileShare'
import { deliveryBase, publicDeliveryBase } from '../../../lib/delivery-base'

const DELIVERY_URL = deliveryBase()
// Link previews are fetched by outside crawlers, so the image needs the public delivery origin.
const PUBLIC_DELIVERY_URL = publicDeliveryBase()

const load = cache(async (handle: string): Promise<PublicProfile | null> => {
  const res = await fetch(`${DELIVERY_URL}/profile/${encodeURIComponent(handle)}`, { next: { revalidate: 300 } })
  // The delivery JSON already leaves hidden sections out; this removes them again so the page cannot show one (issue #291).
  return res.ok ? (applyHiddenSections(await res.json()) as unknown as PublicProfile) : null
})

/** A verified custom domain wins as the canonical host. A lookup failure falls back to the site URL. */
const customHostname = cache(async (did: string): Promise<string | null> => {
  try {
    const row = await getDomainStore().get(did)
    return row?.status === 'active' ? row.hostname : null
  } catch (err) {
    reportError('custom hostname read failed', err)
    return null
  }
})

const canonicalFor = async (p: PublicProfile, handle: string) => profileCanonical(p.handle ?? handle, await customHostname(p.did))

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }): Promise<Metadata> {
  const { handle } = await params
  const p = await load(handle)
  if (!p) return { title: 'Profile not found', robots: { index: false } }
  const meta = profileMetadata(p, handle, PUBLIC_DELIVERY_URL, await canonicalFor(p, handle), siteUrl())
  // oEmbed discovery (issue #288). The URL is always on this site, even when the canonical is a custom domain.
  return { ...meta, alternates: { ...meta.alternates, types: { 'application/json+oembed': oembedDiscoveryUrl(p.handle ?? handle, siteUrl()) } } }
}

export default async function ProfilePage({ params, searchParams }: { params: Promise<{ handle: string }>; searchParams: Promise<{ report?: string }> }) {
  const { handle } = await params
  const { report } = await searchParams
  const p = await load(handle)
  if (!p) return <PageMain narrow><h1>Profile not found</h1></PageMain>
  // Only https links render, and accounts the user hid stay off the page.
  // Aggregate daily counter only: no IP, user agent, or cookie is stored (issue #173).
  await recordProfileView(getPool(), p.did, await headers())
  const accounts = (p.verifiedAccounts ?? []).filter((a) => !a.hidden && /^https:\/\//.test(a.uri))
  const links = pageAllLinks(p)
  const languages = pageLanguages(p)
  const wallets = pageWallets(p)
  const apps = pageAtprotoApps(p)
  const interests = pageInterests(p)
  const colors = pageColors(p)
  const webpSrcSet = avatarWebpSrcSet(p, PUBLIC_DELIVERY_URL)
  const plus = (await resolvePlan(p.did)) === 'plus'
  const gallery = pageGallery(p, plus)
  const header = pageHeader(p, plus)
  // Email and phone are not in the delivery JSON. They are read from the owner's record and shown only here (issue #290).
  const contactLinks = pageContactLinks(p)
  const priv = await loadPrivateContact(p.did)
  const hasContact = Boolean(priv?.phone || priv?.email || contactLinks.contactFormUrl || contactLinks.calendarUrl)
  const name = p.displayName ?? p.handle
  const jsonLd = jsonLdString(personJsonLd(p, await canonicalFor(p, handle), PUBLIC_DELIVERY_URL))
  const list = 'mt-3 mb-0 flex list-none flex-wrap justify-center gap-x-5 gap-y-2 p-0'
  return (
    <PageMain narrow>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <div
        className={`flex flex-col items-center text-center [&_p]:mb-2${colors ? ' rounded-bv-card border-[1.5px] border-solid border-bv-line px-4 py-8 [&_a]:text-inherit [&_a:hover]:text-inherit [&_p]:text-inherit' : ''}`}
        {...(colors ? { style: { backgroundColor: colors.background, color: colors.text } } : {})}
      >
        {header && (
          <div className="relative mb-5 aspect-[3/1] w-full overflow-hidden rounded-bv-card bg-bv-white">
            {/* Signed delivery path, never a raw PDS URL. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${PUBLIC_DELIVERY_URL}${header.url}`} alt={header.alt} className="size-full object-cover" referrerPolicy="no-referrer" />
            {header.textColor && <h1 className="absolute inset-x-0 bottom-0 m-0 px-4 py-3 text-left" style={{ color: header.textColor }}>{name}</h1>}
          </div>
        )}
        {p.avatar && <AvatarRing src={`${PUBLIC_DELIVERY_URL}${p.avatar.url}`} alt="" size={380} referrerPolicy="no-referrer" priority {...(webpSrcSet ? { webpSrcSet, sizes: AVATAR_SIZES } : {})} />}
        {!(header && header.textColor) && <h1 className="mt-5 mb-2">{name}</h1>}
        {p.pronouns && <p>{p.pronouns}</p>}
        {(p.jobTitle || p.company) && <p>{[p.jobTitle, p.company].filter(Boolean).join(', ')}</p>}
        {p.location && <p>{p.location}</p>}
        {p.timezone && <p>Time zone: {p.timezone}</p>}
        {p.description && <p>{p.description}</p>}
        {interests.length > 0 && <p>Interests: {interests.join(', ')}</p>}
        {languages.length > 0 && (
          <p>
            Languages:{' '}
            {languages.map((l, i) => (
              <span key={l.tag}>
                {i > 0 && ', '}
                <span lang={l.tag}>{l.name}</span>
                {l.primary && ' (primary)'}
              </span>
            ))}
          </p>
        )}
        {links.length > 0 && (
          <ul aria-label="Links" className={list}>
            {links.map((l) => (
              <li key={l.url}>
                <a href={l.url} rel={l.selfDeclared ? 'nofollow noopener noreferrer ugc' : 'me nofollow noopener noreferrer'}>{l.label}</a>
              </li>
            ))}
          </ul>
        )}
        {hasContact && (
          <section aria-labelledby="contact-heading">
            <h2 id="contact-heading" className="mt-4 mb-1 text-base">Contact</h2>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {priv?.phone && <li>Phone: <a href={`tel:${priv.phone}`}>{priv.phone}</a></li>}
              {priv?.email && <li>Email: <a href={`mailto:${priv.email}`}>{priv.email}</a></li>}
              {contactLinks.contactFormUrl && <li><a href={contactLinks.contactFormUrl} rel="nofollow noopener noreferrer ugc">Contact form</a></li>}
              {contactLinks.calendarUrl && <li><a href={contactLinks.calendarUrl} rel="nofollow noopener noreferrer ugc">Book a time</a></li>}
            </ul>
          </section>
        )}
        {wallets.length > 0 && (
          <section aria-labelledby="wallets-heading">
            <h2 id="wallets-heading" className="mt-4 mb-1 text-base">Wallets (not verified)</h2>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {wallets.map((w) => (
                <li key={`${w.chain}:${w.address}`}>
                  {w.label ? `${w.label}, ` : ''}{w.chain}: <code className="break-all">{w.address}</code> <span>(not verified)</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {accounts.length > 0 && (
          <ul aria-label="Linked accounts" className={list}>
            {accounts.map((a) => (
              <li key={a.uri}>
                <a href={a.uri} rel="me noopener" title="Verified by BlueyVatar">{PLATFORM_LABELS[a.platform] ?? a.platform} <span aria-label="verified">✓</span></a>
              </li>
            ))}
          </ul>
        )}
        {apps.length > 0 && (
          <p>
            On atproto: <span aria-label="atproto apps">{apps.join(', ')}</span>
          </p>
        )}
      </div>
      {gallery.length > 0 && (
        <ul aria-label="Gallery" className="mt-8 mb-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3">
          {gallery.map((g) => (
            <li key={g.url} className="m-0">
              <figure className="m-0">
                {/* Signed delivery paths, never raw PDS URLs. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${PUBLIC_DELIVERY_URL}${g.url}`} alt={g.caption ?? ''} loading="lazy" referrerPolicy="no-referrer" className="aspect-square w-full rounded-bv-card border border-solid border-bv-line bg-bv-white object-cover" />
                {g.caption && <figcaption className="mt-1 text-sm text-bv-ink-2">{g.caption}</figcaption>}
              </figure>
            </li>
          ))}
        </ul>
      )}
      {p.handle && <ProfileShare handle={p.handle} deliveryBase={PUBLIC_DELIVERY_URL} profileUrl={await canonicalFor(p, handle)} />}
      <ReportForm did={p.did} source="profile" back={`/p/${encodeURIComponent(handle)}`} status={report} />
    </PageMain>
  )
}
