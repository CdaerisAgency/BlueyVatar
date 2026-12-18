// Opt-in fixture resolver for the load test (issue #149).
// The load-test seed writes synthetic accounts (DIDs did:plc:zzlt..., handles *.loadtest.invalid)
// that do not exist on plc.directory or any PDS. With LOADTEST_FIXTURE_RESOLVER=1 the delivery
// app answers those identifiers from the seeded repos and images rows and serves a synthetic
// original image, so a staging run sends no lookups to plc.directory, DNS, or a PDS.
// Every other identifier goes to the real resolver unchanged.
// tools/loadtest/src/local-server.mjs uses the same class for local runs.
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type pg from 'pg'
import type { Candidate } from '@blueyvatar/core'
import type { AvatarResolver, GalleryItem, Identity } from './resolver.js'
import type { IndexStore } from './store.js'

const FIXTURE_FLAG = 'LOADTEST_FIXTURE_RESOLVER'
/** Prefix of every DID the load-test seed writes (tools/loadtest/src/seed.mjs). */
const FIXTURE_DID_PREFIX = 'did:plc:zzlt'
/** Suffix of every handle the load-test seed writes. */
const FIXTURE_HANDLE_SUFFIX = '.loadtest.invalid'
/** PDS endpoint given to fixture identities. The .invalid TLD never resolves. */
export const FIXTURE_PDS = 'https://pds.loadtest.invalid'

export const FIXTURE_WARNING =
  `${FIXTURE_FLAG}=1: the load-test fixture resolver is ON. Synthetic did:plc:zzlt accounts are served from the database ` +
  'with a synthetic image. Remove the setting and redeploy as soon as the load test ends.'

type Env = Record<string, string | undefined>

/** True when the flag asks for the fixture resolver. Only the exact value "1" turns it on. */
function fixtureResolverRequested(env: Env): boolean {
  return env[FIXTURE_FLAG] === '1'
}

/**
 * Startup guard. Returns whether the fixture resolver is enabled and throws when the flag is set
 * outside staging: FLY_APP_NAME must end in "-staging", or be unset on a non-production local run.
 */
export function assertFixtureResolverAllowed(env: Env): boolean {
  if (!fixtureResolverRequested(env)) return false
  const app = env.FLY_APP_NAME?.trim() ?? ''
  if (app) {
    if (!app.endsWith('-staging')) {
      throw new Error(`Refusing to start: ${FIXTURE_FLAG}=1 is only allowed on a staging app, and FLY_APP_NAME is "${app}". Remove ${FIXTURE_FLAG}.`)
    }
    return true
  }
  if (env.NODE_ENV === 'production') {
    throw new Error(`Refusing to start: ${FIXTURE_FLAG}=1 with NODE_ENV=production and no FLY_APP_NAME. The fixture resolver runs only on a "-staging" Fly app or a local non-production run.`)
  }
  return true
}

/** Whether an identifier belongs to the synthetic load-test accounts, decided by its shape alone. */
export function isFixtureIdentifier(identifier: { kind: 'did' | 'handle'; value: string }): boolean {
  return identifier.kind === 'did'
    ? identifier.value.startsWith(FIXTURE_DID_PREFIX)
    : identifier.value.toLowerCase().endsWith(FIXTURE_HANDLE_SUFFIX)
}

/** Looks up a seeded account by DID or lowercase handle. */
export type FixtureRepoLookup = (identifier: { kind: 'did' | 'handle'; value: string }) => Promise<{ did: string; handle: string | null } | null>

/**
 * Repo lookup backed by the repos table.
 * @public Also imported by tools/loadtest/src/local-server.mjs from the built dist/ output, which knip can trace to this file only after a build.
 */
export function pgFixtureRepos(pool: pg.Pool): FixtureRepoLookup {
  return async ({ kind, value }) => {
    const sql = kind === 'did' ? 'SELECT did, handle FROM repos WHERE did = $1' : 'SELECT did, handle FROM repos WHERE lower(handle) = $1'
    const { rows } = await pool.query<{ did: string; handle: string | null }>(sql, [kind === 'did' ? value : value.toLowerCase()])
    return rows[0] ?? null
  }
}

export interface FixtureResolverOptions {
  index: IndexStore
  repos: FixtureRepoLookup
  /** Synthetic original image bytes, created once on first use. */
  original: () => Promise<Uint8Array>
  /**
   * Resolver for identifiers that are not fixtures. Absent means every identifier is treated as a
   * fixture (local runs, where the database holds only seeded rows).
   */
  fallback?: AvatarResolver
  /** Simulated identity resolution cost on a cache miss, in ms. Default 0. */
  coldMs?: number
  /** Simulated PDS getBlob cost, in ms. Default 0. */
  blobMs?: number
  sleep?: (ms: number) => Promise<void>
}

const CACHE_MAX = 200_000

/** Serves seeded load-test accounts from the database. Never contacts plc.directory or a PDS for them. */
export class FixtureResolver implements AvatarResolver {
  private cache = new Map<string, Identity>()
  private originalBytes: Promise<Uint8Array> | null = null
  private sleep: (ms: number) => Promise<void>

  constructor(private opts: FixtureResolverOptions) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  private handles(identifier: { kind: 'did' | 'handle'; value: string }) {
    return !this.opts.fallback || isFixtureIdentifier(identifier)
  }

  private handlesIdentity(identity: Identity) {
    return !this.opts.fallback || identity.did.startsWith(FIXTURE_DID_PREFIX)
  }

  async resolveIdentity(identifier: { kind: 'did' | 'handle'; value: string }, opts?: { verifyHandle?: boolean }): Promise<Identity | null> {
    if (!this.handles(identifier)) return this.opts.fallback!.resolveIdentity(identifier, opts)
    const key = `${identifier.kind}:${identifier.value.toLowerCase()}`
    const hit = this.cache.get(key)
    if (hit) return hit
    if (this.opts.coldMs) await this.sleep(this.opts.coldMs)
    // An unseeded fixture identifier is a miss. It never falls through to the real resolver.
    const row = await this.opts.repos(identifier)
    if (!row) return null
    const id: Identity = { did: row.did, handle: row.handle, pds: FIXTURE_PDS }
    this.cache.set(key, id)
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!)
    return id
  }

  async candidates(identity: Identity): Promise<Candidate[]> {
    if (!this.handlesIdentity(identity)) return this.opts.fallback!.candidates(identity)
    const imgs = await this.opts.index.serviceImages(identity.did)
    return imgs.map((i) => ({
      source: i.isDefault ? 'blueyvatar-default' : 'blueyvatar',
      did: identity.did,
      blob: { cid: i.cid, mimeType: i.mimeType },
      rating: i.rating,
      updatedAt: i.createdAt,
    }))
  }

  async galleryItems(identity: Identity): Promise<GalleryItem[]> {
    if (!this.handlesIdentity(identity)) return this.opts.fallback!.galleryItems(identity)
    return []
  }

  async getRecord(identity: Identity, collection: string, rkey: string): Promise<Record<string, unknown> | null> {
    if (!this.handlesIdentity(identity)) return this.opts.fallback!.getRecord(identity, collection, rkey)
    return null
  }

  async getBlob(identity: Identity, cid: string): Promise<Uint8Array> {
    if (!this.handlesIdentity(identity)) return this.opts.fallback!.getBlob(identity, cid)
    if (this.opts.blobMs) await this.sleep(this.opts.blobMs)
    // A failed attempt is not kept, so one bad fork does not fail every later fetch.
    this.originalBytes ??= this.opts.original().catch((err: unknown) => { this.originalBytes = null; throw err })
    return this.originalBytes
  }

  async repoApps(identity: Identity): Promise<{ id: string; name: string; url: string }[]> {
    if (!this.handlesIdentity(identity)) return (await this.opts.fallback!.repoApps?.(identity)) ?? []
    return []
  }
}

/**
 * Synthetic 1024 x 1024 noise JPEG, about the size of a typical uploaded avatar original.
 * Made in a forked worker so sharp is never loaded into the delivery process itself.
 * @public Also imported from the built dist/ output by tools/loadtest/src/local-server.mjs and fixture-image.sandbox.test.ts, which knip can trace to this file only after a build.
 */
export function syntheticOriginal(): Promise<Uint8Array> {
  const workerPath = fileURLToPath(new URL('./fixture-image-worker.js', import.meta.url))
  return new Promise((resolve, reject) => {
    const child = fork(workerPath, [], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], serialization: 'json' })
    child.once('message', (msg: { ok: boolean; output?: string; error?: string }) => {
      if (msg.ok && msg.output) resolve(new Uint8Array(Buffer.from(msg.output, 'base64')))
      else reject(new Error(msg.error ?? 'synthetic image failed'))
    })
    child.once('error', reject)
    child.once('exit', (code) => { if (code !== 0) reject(new Error(`synthetic image worker exited with ${code}`)) })
  })
}

export interface SelectResolverDeps {
  real: () => AvatarResolver
  index: IndexStore
  pool?: pg.Pool
  warn: (msg: string) => void
  /** Injected in tests. Defaults to syntheticOriginal. */
  original?: () => Promise<Uint8Array>
}

/** Picks the resolver for server.ts. Runs the startup guard first. */
export function selectResolver(env: Env, deps: SelectResolverDeps): AvatarResolver {
  if (!assertFixtureResolverAllowed(env)) return deps.real()
  if (!deps.pool) throw new Error(`Refusing to start: ${FIXTURE_FLAG}=1 needs DATABASE_URL, because fixture accounts are read from the repos table.`)
  deps.warn(FIXTURE_WARNING)
  return new FixtureResolver({ index: deps.index, repos: pgFixtureRepos(deps.pool), original: deps.original ?? syntheticOriginal, fallback: deps.real() })
}
