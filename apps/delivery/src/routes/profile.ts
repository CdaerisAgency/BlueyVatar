import {
  normalizeBackgroundColor, EXPORT_CONTENT_TYPES, EXPORT_FORMATS, buildExport, exportFileName, toExportProfile, type ExportFormat, GALLERY_MAX, isPlusDid, ratingAllowed, entitlementsFor, profileExtras, resolveProfileLinks, parseIdentifier, pickCandidate,
} from '@blueyvatar/core'
import { applyHiddenSections, HIDDEN_SECTIONS, parseHiddenSections } from '@blueyvatar/core/profile-sections'
import { apiContact, privateContactOf } from '@blueyvatar/core/profile-contact'
import { profileHeader } from '@blueyvatar/core/profile-header'
import { labelBlocksBlob, selfLabelHidesAccount } from '../label-block.js'
import type { Hono } from 'hono'
import { cors } from 'hono/cors'
import { gateProfile, meter, type Ctx } from '../context.js'
import { fail, type AppEnv } from '../http.js'
import type { Identity } from '../resolver.js'

/** Export suffixes on /profile/:id. */
const EXPORT_SUFFIX = new RegExp(`\\.(${EXPORT_FORMATS.join('|')})$`, 'i')
const isExportFormat = (v: string): v is ExportFormat => (EXPORT_FORMATS as readonly string[]).includes(v)

export function mountProfile(app: Hono<AppEnv>, ctx: Ctx): void {
  const { deps, logger, metrics, profileBase, entitleOrFail, isCrossOrigin, signedPath, findIdentity } = ctx

  // Hovercards on other sites read profile JSON from the browser. No cookies are
  // used, so any origin may read it; publishable keys still enforce their domains.
  app.use('/profile/*', cors({
    origin: '*',
    allowMethods: ['GET'],
    exposeHeaders: ['x-rate-limit-limit', 'x-rate-limit-remaining', 'x-rate-limit-reset', 'x-tier'],
  }))

  app.get('/profile/:id', async (c) => {
    const entitled = await entitleOrFail(c)
    if (!entitled.ok) return entitled.res
    const e = entitled.e
    // Cross-origin browser callers are hovercards embedded on other sites; which plans may do this is an admin setting.
    // Same-origin pages and server-to-server calls without an Origin header are not gated.
    const settings = deps.settings.current()
    if (isCrossOrigin(c) && !(e.keyKind === null ? settings.profileAccess.anonymous : entitlementsFor(e.tier, settings).hovercards)) {
      return fail(c, 403, 'tier_required', 'Cross-origin profile access depends on your plan. See https://blueyvatar.com/pricing')
    }
    // Exports use a suffix (/profile/alice.test.vcf) or ?format=vcf. A suffix is only an export when
    // the rest parses as an identifier. ".md" is also a real top-level domain, so a handle that ends
    // in .md keeps working: it is tried as a whole handle first, and only a miss becomes an export.
    const raw = c.req.param('id')
    const queryFormat = c.req.query('format')?.toLowerCase()
    // An unknown ?format= value is ignored, as it was before exports existed.
    let format: ExportFormat | null = queryFormat !== undefined && isExportFormat(queryFormat) ? queryFormat : null
    let id = parseIdentifier(raw)
    let identity: Identity | null | undefined
    const suffix = format === null ? EXPORT_SUFFIX.exec(raw) : null
    if (suffix) {
      const bare = parseIdentifier(raw.slice(0, -suffix[0].length))
      if (bare) {
        const whole = suffix[1]!.toLowerCase() === 'md' && id ? await findIdentity(id) : null
        if (whole) identity = whole
        else {
          id = bare
          format = suffix[1]!.toLowerCase() as ExportFormat
        }
      }
    }
    if (!id) return fail(c, 400, 'invalid_identifier', 'Expected a hash, handle, or DID')
    if (identity === undefined) identity = await findIdentity(id)
    metrics.inc('delivery_resolutions_total', { route: 'profile', result: identity ? 'found' : 'miss' })
    if (e.licenseId) await meter(ctx, 'profile_json', deps.usage.add(e.licenseId, 'profile_json'))
    const gate = await gateProfile(c, ctx, id, e, identity)
    if (!gate.ok) return gate.res
    identity = gate.identity
    const vis = gate.vis
    // Same condition as the profile_json meter, so the keyed-call count has one source of truth. Never blocks the response.
    if (e.licenseId) await meter(ctx, 'profile_call', deps.usage.addProfileCall(identity.did))

    let ownReadFailed = false
    let bskyReadFailed = false
    const [bsky, own, labels] = await Promise.all([
      deps.resolver.getRecord(identity, 'app.bsky.actor.profile', 'self').catch(() => {
        bskyReadFailed = true
        return null
      }),
      deps.resolver.getRecord(identity, 'com.blueyvatar.profile', 'self').catch((err) => {
        ownReadFailed = true
        logger.warn('profile record read failed; hiding every hideable section', { did: identity.did, err })
        return null
      }),
      deps.index.labelsFor(identity.did),
    ])
    // The !no-unauthenticated self-label hides the whole account. A failed read cannot rule it out, so it hides too.
    if (bskyReadFailed || selfLabelHidesAccount(bsky)) return fail(c, 404, 'not_found', 'No profile')
    const picked = pickCandidate(await deps.resolver.candidates(identity, bsky, labels), 'g', false)
    // Attested claims only. The Free tier cap applies to the JSON (spec section 11.1); the
    // oldest verifications are kept. Hidden accounts stay in the list with hidden: true.
    const cap = entitlementsFor(e.tier, deps.settings.current()).maxVerifiedAccountsInJson
    const verified = await deps.index.verifiedAccounts(identity.did)
    let appsReadFailed = false
    const atprotoApps = (await deps.resolver.repoApps?.(identity).catch((err) => {
      appsReadFailed = true
      logger.warn('repo apps read failed; sending no-store', { did: identity.did, err })
      return []
    })) ?? []
    // Gallery images are a Plus user feature (spec section 11.2). They follow the avatar rules:
    // the rating filter is the avatar default (g), blocked images never come back, and URLs
    // are signed /img paths. The page shows at most GALLERY_MAX.
    const plus = isPlusDid(identity.did, deps.plusDids) || (await deps.index.hasPlusSubscription(identity.did, new Date(deps.now?.() ?? Date.now())))
    const gallery = plus
      ? (await deps.resolver.galleryItems(identity, bsky, labels))
          .filter((g) => ratingAllowed(g.rating, 'g'))
          .slice(0, GALLERY_MAX)
          .map((g) => ({ url: signedPath(c, e, vis, identity.did, g.cid, 512, 'png'), caption: g.caption }))
      : []
    // Header image (issue #289): same Plus gate and rating rule as the gallery. It lives in the profile record, so a failed
    // record read (own is null) means no header. Blocked and label-removed images never come back.
    const hdr = profileHeader(own)
    const header = plus && hdr && ratingAllowed(hdr.rating, 'g') && !(await deps.index.isBlocked(identity.did, hdr.cid)) && !(await labelBlocksBlob(deps.index, identity.did, hdr.cid, labels))
      ? { url: signedPath(c, e, vis, identity.did, hdr.cid, 1500, 'webp', 85, true), width: 1500, height: 500, alt: hdr.alt, textColor: hdr.textColor }
      : null
    // Fail closed: without the record the hidden list is unknown, so nothing hideable goes out and the response is never cached.
    c.header('cache-control', ownReadFailed || appsReadFailed ? 'no-store' : 'private, max-age=300')
    const full = {
      did: identity.did,
      handle: identity.handle,
      displayName: bsky?.displayName ?? null,
      description: bsky?.description ?? null,
      links: resolveProfileLinks(identity.did, bsky?.links, await deps.index.profileLinks(identity.did)),
      // `url` stays the 256 pixel PNG. `variants` is additive: signed paths for responsive pages (webp 256 and 512, png 512).
      avatar: picked.kind === 'image'
        ? {
            url: signedPath(c, e, vis, identity.did, picked.candidate.blob.cid, 256, 'png'),
            source: picked.candidate.source,
            variants: ([[256, 'webp', 85], [512, 'webp', 85], [512, 'png']] as const).map(([size, format, quality]) => ({
              size, format, url: signedPath(c, e, vis, identity.did, picked.candidate.blob.cid, size, format, quality),
            })),
          }
        : null,
      jobTitle: own?.jobTitle ?? null,
      company: own?.company ?? null,
      location: own?.location ?? null,
      pronouns: own?.pronouns ?? null,
      pronunciation: own?.pronunciation ?? null,
      timezone: own?.timezone ?? null,
      interests: own?.interests ?? [],
      // languages, socialLinks, and wallets. Wallets the owner did not opt in to show are never sent.
      ...profileExtras(own),
      // #rrggbb or null. A stored value that is not exactly that shape is treated as unset.
      backgroundColor: normalizeBackgroundColor(own?.backgroundColor),
      gallery,
      header,
      // Only the contact form and calendar URLs the owner shows. Email and phone never go in JSON (issue #290).
      contact: apiContact(privateContactOf(own)),
      verifiedAccounts: cap === null ? verified : verified.slice(0, cap),
      atprotoApps,
      profileUrl: identity.handle ? `/p/${identity.handle}` : null,
    }
    // Sections the owner hid are removed from every output, including the owner's own view (issue #291).
    const hidden = ownReadFailed ? [...HIDDEN_SECTIONS] : parseHiddenSections(own?.hiddenSections)
    const body = applyHiddenSections(full, hidden)
    if (!format) return c.json(body)
    // Exports carry the public fields of that same object: no DID, plan, email data, or hidden wallets.
    const file = toExportProfile({
      profile: body,
      deliveryOrigin: (deps.publicUrl ?? new URL(c.req.url).origin).replace(/\/+$/, ''),
      profileBaseUrl: profileBase,
      hiddenSections: hidden,
      // Shown phone and email go into the vCard only, never into JSON or Markdown (issue #290).
      ...(format === 'vcf' ? { privateContact: privateContactOf(own) } : {}),
    })
    c.header('content-type', EXPORT_CONTENT_TYPES[format])
    c.header('content-disposition', `attachment; filename="${exportFileName(identity.handle, format)}"`)
    return c.body(buildExport(format, file))
  })
}
