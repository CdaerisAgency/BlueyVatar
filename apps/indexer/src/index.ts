import { Tap } from '@atproto/tap'
import pg from 'pg'
import { billingPurgeJob } from './billing-retention.js'
import { sessionPurgeJob } from './session-retention.js'
import { screenshotPurgeJob } from './bug-report-retention.js'
import { moderationDigestJob } from './moderation-digest.js'
import { keyExpiryReminderJob } from './key-expiry-reminder.js'
import { effectsSwitch, scheduleSwitch } from './switches.js'
import { logRetentionJob } from './log-retention.js'
import { rateCleanupJob } from './rate-cleanup.js'
import { effectOffersJob } from './effect-offers.js'
import { startJobs, type JobFactory } from './jobs/schedule.js'
import { purgerFromEnv } from './cloudflare.js'
import { warmerFromEnv } from './warm.js'
import { warmNextLookJob } from './warm-next-look.js'
import type { IndexWrites } from './handlers.js'
import { PgIndexWrites } from './pg-writes.js'
import { reverifyJob } from './reverify-wiring.js'
import { IndexerHealth, probeTap, startHealthServer } from './health.js'
import { errors, log, metrics } from './obs.js'
import { createIndexer, createTracker, superviseChannel } from './wiring.js'
import { PgLabelStore, labelerDidsFromEnv, runLabeler } from './labels.js'
import { wsLabelSource } from './label-stream.js'
import { posInt } from './env.js'

/**
 * Tap runs as its own Fly app, configured with the service profile
 * record as its signal collection and the collections in handlers.ts as
 * its collection filters (spec section 4). Tap is in beta; Jetstream is the
 * documented fallback.
 */
const tapUrl = process.env.TAP_URL ?? 'http://localhost:2480'
const tap = new Tap(tapUrl, { adminPassword: process.env.TAP_ADMIN_PASSWORD })

// One warm hook (or undefined when warming is off), shared by upload warming and the next-look job so their caps add up.
const warm = warmerFromEnv()

/** Scheduled jobs, started in this order when Postgres is on. A new job is one new file and one line here. */
const jobs: JobFactory[] = [
  reverifyJob,
  billingPurgeJob,
  sessionPurgeJob,
  screenshotPurgeJob,
  moderationDigestJob,
  keyExpiryReminderJob,
  effectsSwitch.job,
  scheduleSwitch.job,
  effectOffersJob,
  (pool) => warmNextLookJob(pool, process.env, warm),
  logRetentionJob,
  rateCleanupJob,
]

// Postgres when DATABASE_URL is set (schema in db/migrations); console logging for local dev.
function writes(): IndexWrites {
  const url = process.env.DATABASE_URL
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: posInt(process.env.PG_POOL_MAX, 5) })
    pool.on('error', (err) => {
      metrics.inc('indexer_postgres_errors_total')
      log.error('postgres pool error', { err })
      errors.captureException(err, { tags: { task: 'postgres_pool' } })
    })
    startJobs(pool, jobs)
    // The purger reports failed purges to Sentry itself, so the runtime writers only need a void hook.
    const purge = purgerFromEnv()
    const purgeCache = async (did: string, cids: string[]): Promise<void> => { await purge(did, cids) }
    // Moderation labels (issue #207): one subscription per DID in LABELER_DIDS. Off when the list is empty.
    const labelers = labelerDidsFromEnv()
    if (labelers.length === 0) log.info('LABELER_DIDS is not set; label enforcement is off')
    const labelStore = new PgLabelStore(pool, { onRemoved: purgeCache })
    for (const did of labelers) void runLabeler(did, wsLabelSource(did), labelStore)
    return new PgIndexWrites(pool, { onPurge: purgeCache, onWarm: warm })
  }
  if (process.env.INDEXER_LOG_ONLY !== '1') {
    throw new Error('DATABASE_URL is not set. Set INDEXER_LOG_ONLY=1 to log index writes without storing them (local development only).')
  }
  log.warn('INDEXER_LOG_ONLY is set; index writes are logged, not stored')
  // Logs the operation and the account DID only, never the record contents.
  const didOf = (arg: unknown) => (typeof arg === 'string' ? arg : (arg as { did?: unknown } | undefined)?.did)
  const dev = (op: string) => async (...args: unknown[]) => log.info('index write (dev, not stored)', { op, did: didOf(args[0]) })
  return {
    upsertImage: dev('upsertImage'), deleteImage: dev('deleteImage'),
    upsertProfile: dev('upsertProfile'), deleteProfile: dev('deleteProfile'),
    upsertClaim: dev('upsertClaim'), deleteClaim: dev('deleteClaim'),
    upsertProfileLink: dev('upsertProfileLink'), deleteProfileLink: dev('deleteProfileLink'),
    setRepoStatus: dev('setRepoStatus'), purgeImages: dev('purgeImages'),
  }
}
const db = writes()

// Readiness: Tap events or Tap health answers must keep arriving (INDEXER_STALL_SECONDS, default 300).
const stallSeconds = posInt(process.env.INDEXER_STALL_SECONDS, 300)
const health = new IndexerHealth({ windowMs: stallSeconds * 1000 })
const probeEvery = posInt(process.env.TAP_PROBE_INTERVAL_SECONDS, 15)
const probe = () => probeTap({ tapUrl, adminPassword: process.env.TAP_ADMIN_PASSWORD }, health)
  .then((ok) => { if (!ok) log.warn('tap health probe failed') })
void probe()
setInterval(() => void probe(), probeEvery * 1000).unref()
startHealthServer({ health, metrics, port: posInt(process.env.HEALTH_PORT, 8080) })

const tracker = createTracker({ health, metrics, log, errors })
const indexer = createIndexer(db, tracker.onChannelError, tracker.track)

const channel = tap.channel(indexer)
// A stop requested here (SIGTERM) exits 0. Any other end of the channel exits 1; see superviseChannel.
let stopRequested = false
process.on('SIGTERM', () => {
  stopRequested = true
  void channel.destroy()
})
process.on('unhandledRejection', (err) => {
  log.error('unhandled rejection', { err })
  errors.captureException(err, { tags: { task: 'unhandled_rejection' } })
  void errors.flush().finally(() => process.exit(1))
})
log.info('indexer starting', { tapUrl, stallSeconds })
await superviseChannel(channel, {
  stopRequested: () => stopRequested,
  exit: (code) => void errors.flush().finally(() => process.exit(code)),
  onError: (err) => {
    log.error('tap channel failed', { err })
    errors.captureException(err, { tags: { task: 'tap_channel_start' } })
  },
  onStopped: () => health.markChannelStopped(),
})
