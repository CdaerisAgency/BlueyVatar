import { headerImagePath } from '@blueyvatar/core/profile-header'
import { createLogger, restrictedScope, imagePath, Metrics, type ImageFormat, type Identifier, type Logger } from '@blueyvatar/core'
import type { Context } from 'hono'
import type { AppDeps } from './app.js'
import { checkEntitlement, rateKeyForIp, UnknownKeyCache, type EntitlementResult } from './entitlement.js'
import { fail, isCrossOriginRequest, originHost, rateHeaders, type FailResponse } from './http.js'
import { hostAllowed } from './licenses.js'
import type { Identity } from './resolver.js'
import type { Visibility } from './store.js'

export type Ok = Extract<EntitlementResult, { ok: true }>
export type ParsedId = Identifier

const DEFAULT_PROFILE_BASE_URL = 'https://blueyvatar.com'

export function isRestricted(v: Visibility): boolean {
  return v.keyedOnly || v.domainAllowlist.length > 0
}

/** Metering never blocks a response: a failed write is logged and yields null, and delivery goes on. */
export async function meter<T>(ctx: Pick<Ctx, 'logger' | 'metrics'>, op: string, write: Promise<T>): Promise<T | null> {
  return write.catch((err: unknown) => {
    ctx.metrics.inc('delivery_metering_failures_total', { op })
    ctx.logger.warn('metering write failed; delivery continues', { op, err })
    return null
  })
}

/** Everything a route needs, built once in createApp. */
export interface Ctx {
  deps: AppDeps
  logger: Logger
  metrics: Metrics
  /** deps.profileBaseUrl (or the default) with trailing slashes removed. */
  profileBase: string
  clientIp: (c: Context) => string
  entitle: (c: Context, metered?: boolean) => Promise<EntitlementResult>
  entitleOrFail: (c: Context, metered?: boolean) => Promise<Entitled>
  isCrossOrigin: (c: Context) => boolean
  /** The visibility rules for this caller and a visibility record already read, else null (spec section 10.2). */
  visibilityRules: (c: Context, v: Visibility, e: Ok) => Visibility | null
  /** The visibility rules when this caller may fetch the avatar (spec section 10.2), else null. */
  visibilityAllows: (c: Context, did: string, e: Ok) => Promise<Visibility | null>
  signedPath: (c: Context, e: Ok, v: Visibility, did: string, cid: string, size: number, format: ImageFormat, quality?: number, header?: boolean) => string
  findIdentity: (id: ParsedId) => Promise<Identity | null>
}

export function createCtx(deps: AppDeps): Ctx {
  const logger = deps.logger ?? createLogger({ app: 'delivery', write: () => {} })
  const metrics = deps.metrics ?? new Metrics()
  const profileBase = (deps.profileBaseUrl ?? DEFAULT_PROFILE_BASE_URL).replace(/\/+$/, '')
  const profileHost = new URL(profileBase).host
  const unknownKeys = new UnknownKeyCache()

  // Limits key on the client address; an IPv6 client is limited per /64 (see rateKeyForIp).
  const clientIp = (c: Context) => rateKeyForIp(
    (deps.trustCloudflare ? c.req.header('cf-connecting-ip') : undefined)
    ?? deps.remoteAddress?.(c)
    ?? 'unknown',
  )

  async function entitle(c: Context, metered = true) {
    const e = await checkEntitlement(
      {
        headerKey: c.req.header('x-api-key'),
        tokenParam: c.req.query('token'),
        origin: c.req.header('origin'),
        referer: c.req.header('referer'),
        clientIp: clientIp(c),
      },
      deps.licenses,
      deps.limiter,
      deps.settings.current(),
      unknownKeys,
    )
    rateHeaders(c, e, metered)
    if (!e.ok && e.status === 429) metrics.inc('delivery_rate_limit_rejections_total')
    if (!e.ok && e.status === 429 && e.window) {
      c.header('retry-after', String(Math.max(1, e.window.reset - Math.floor(Date.now() / 1000))))
    }
    return e
  }

  /** entitle() for routes that answer a failed check as is; the failure response is in `res`. */
  async function entitleOrFail(c: Context, metered = true): Promise<Entitled> {
    const e = await entitle(c, metered)
    if (!e.ok) return { ok: false, res: fail(c, e.status, e.code, e.message) }
    return { ok: true, e }
  }

  function isCrossOrigin(c: Context): boolean {
    return isCrossOriginRequest(c.req.header('origin'), [new URL(c.req.url).host, profileHost])
  }

  function visibilityRules(c: Context, v: Visibility, e: Ok): Visibility | null {
    if (v.keyedOnly && !e.licenseId) return null
    if (v.domainAllowlist.length > 0) {
      const host = originHost(c)
      if (!host || !hostAllowed(host, v.domainAllowlist)) return null
    }
    return v
  }

  async function visibilityAllows(c: Context, did: string, e: Ok): Promise<Visibility | null> {
    return visibilityRules(c, await deps.index.visibility(did), e)
  }

  // Signed /img path for this caller (issues #68 and #72). Public avatars get an empty scope, so
  // the URL is the same for everyone and the CDN caches it once. Restricted avatars carry the
  // key id or the allowed origin host plus a day bucket, so they cache per caller per day and a
  // leaked URL dies by the end of the next day. The size and format are signed, so a caller
  // only gets the sizes the redirect route granted under its tier.
  function signedPath(c: Context, e: Ok, v: Visibility, did: string, cid: string, size: number, format: ImageFormat, quality?: number, header = false) {
    const scope = isRestricted(v)
      ? restrictedScope(e.licenseId ? `k:${e.licenseId}` : `d:${originHost(c) ?? ''}`, deps.now?.())
      : ''
    // A header image (issue #289) has its own file name, h{width}, and is served 3:1.
    return header ? headerImagePath(deps.imgSigningSecret, did, cid, size, format, quality, scope) : imagePath(deps.imgSigningSecret, did, cid, size, format, quality, scope)
  }

  async function findIdentity(id: ParsedId): Promise<Identity | null> {
    if (id.kind === 'hash') {
      const did = await deps.index.didForEmailHash(id.value)
      return did ? await deps.resolver.resolveIdentity({ kind: 'did', value: did }) : null
    }
    return deps.resolver.resolveIdentity(id)
  }

  return { deps, logger, metrics, profileBase, clientIp, entitle, entitleOrFail, isCrossOrigin, visibilityRules, visibilityAllows, signedPath, findIdentity }
}

type Entitled = { ok: true; e: Ok } | { ok: false; res: FailResponse }

export type GateResult<I extends Identity = Identity> =
  | { ok: true; identity: I; vis: Visibility }
  | { ok: false; res: FailResponse }

/**
 * The checks every profile-shaped route runs after resolving an identity: it exists (and has a
 * handle when `requireHandle`), its repo is active, the profile is not hidden, and, unless
 * `visibility` is false, this caller passes the visibility rules. A miss and a hidden profile
 * answer 404. A restricted profile answers 403 for a handle or DID and 404 for a hash, so a hash
 * lookup cannot tell a restricted profile from an unlinked one.
 */
export type HandledIdentity = Identity & { handle: string }

export async function gateProfile(
  c: Context, ctx: Ctx, id: ParsedId, e: Ok, identity: Identity | null,
  opts: { requireHandle: true; visibility?: boolean },
): Promise<GateResult<HandledIdentity>>
export async function gateProfile(
  c: Context, ctx: Ctx, id: ParsedId, e: Ok, identity: Identity | null,
  opts?: { requireHandle?: boolean; visibility?: boolean },
): Promise<GateResult>
export async function gateProfile(
  c: Context,
  ctx: Ctx,
  id: ParsedId,
  e: Ok,
  identity: Identity | null,
  opts: { requireHandle?: boolean; visibility?: boolean } = {},
): Promise<GateResult> {
  const { deps } = ctx
  const miss = { ok: false, res: fail(c, 404, 'not_found', 'No profile') } as const
  if (!identity || (opts.requireHandle && !identity.handle) || !(await deps.index.isRepoActive(identity.did))) return miss
  const vis = await deps.index.visibility(identity.did)
  if (vis.hiddenProfile) return miss
  if (opts.visibility !== false && !ctx.visibilityRules(c, vis, e)) {
    return id.kind === 'hash' ? miss : { ok: false, res: fail(c, 403, 'access_denied', 'Profile not available to this caller') }
  }
  return { ok: true, identity: identity as HandledIdentity, vis }
}

/** Resolves the identity, meters the origin resolution, then runs the profile gate. /go and /qr use it. */
export async function resolveGated(c: Context, ctx: Ctx, id: ParsedId, e: Ok, opts: { visibility?: boolean } = {}): Promise<GateResult<HandledIdentity>> {
  const identity = await ctx.findIdentity(id)
  if (e.licenseId) await meter(ctx, 'origin_resolution', ctx.deps.usage.add(e.licenseId, 'origin_resolution'))
  return gateProfile(c, ctx, id, e, identity, { requireHandle: true, visibility: opts.visibility })
}
