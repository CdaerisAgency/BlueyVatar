import { SimpleIndexer } from '@atproto/tap'
import { handleRecord, type IndexWrites } from './handlers.js'

/** Wraps one event handler (readiness bookkeeping, metrics, error reporting). It must rethrow failures so the event is not acked. */
type TrackEvent = (type: 'identity' | 'record', id: number, run: () => Promise<void>) => Promise<void>

const passthrough: TrackEvent = (_type, _id, run) => run()

/**
 * Maps Tap events to index writes. `SimpleIndexer` acks an event only after the handler resolves,
 * and the channel never acks an event whose handler threw, so Tap redelivers it. Shared by
 * `index.ts` and the live Tap test (issue #42) so the test exercises the production wiring.
 * `track` lets `index.ts` add readiness and metrics around each handler without changing the ack rule.
 */
export function createIndexer(db: IndexWrites, onError: (err: Error) => void, track: TrackEvent = passthrough): SimpleIndexer {
  const indexer = new SimpleIndexer()
  indexer.identity((evt) => track('identity', evt.id, async () => {
    await db.setRepoStatus(evt.did, evt.handle, evt.isActive, evt.status)
  }))
  indexer.record((evt) => track('record', evt.id, async () => {
    await handleRecord(
      { did: evt.did, collection: evt.collection, rkey: evt.rkey, cid: evt.cid, action: evt.action, record: evt.record as Record<string, unknown> | undefined },
      db,
    )
  }))
  indexer.error(onError)
  return indexer
}

/** What `createTracker` needs from the process. */
export interface TrackerDeps {
  health: { markEvent(id: number): void; markFailure(): void }
  metrics: { inc(name: string, labels: Record<string, string>): void }
  log: { warn(msg: string, fields: Record<string, unknown>): void; error(msg: string, fields: Record<string, unknown>): void }
  errors: { captureException(err: unknown, context: { tags: Record<string, string> }): void }
}

/** A Postgres data error: SQLSTATE class 22 (a value the column cannot hold) or 54000 (a row too large for an index). Retrying the same event cannot succeed. */
function isPgDataError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && (code.startsWith('22') || code === '54000')
}

/**
 * Builds the per-event `track` wrapper (readiness, metrics, error reporting) and the channel error callback.
 * Both share one set of reported errors, so a handler failure is logged and sent to Sentry once.
 */
export function createTracker(d: TrackerDeps): { track: TrackEvent; onChannelError: (err: Error) => void } {
  const reported = new WeakSet<Error>()
  const track: TrackEvent = async (type, id, run) => {
    try {
      await run()
      d.health.markEvent(id)
      d.metrics.inc('indexer_events_total', { type, result: 'ok' })
    } catch (err) {
      if (isPgDataError(err)) {
        // Acked and dropped so one bad record cannot stall the channel. The warning carries the error for review.
        d.health.markEvent(id)
        d.metrics.inc('indexer_events_total', { type, result: 'dropped' })
        d.log.warn('event dropped: Postgres rejected its data', { type, eventId: id, err })
        d.errors.captureException(err, { tags: { task: 'tap_event_dropped', event_type: type } })
        return
      }
      d.health.markFailure()
      d.metrics.inc('indexer_events_total', { type, result: 'error' })
      d.log.error('event handling failed', { type, eventId: id, err })
      d.errors.captureException(err, { tags: { task: 'tap_event', event_type: type } })
      if (err instanceof Error) reported.add(err)
      throw err
    }
  }
  const onChannelError = (err: Error) => {
    // The channel wraps a handler failure in its own Error; `cause` is the handler's error, already reported.
    if (err.cause instanceof Error && reported.has(err.cause)) return
    d.log.error('tap error', { err })
    d.errors.captureException(err, { tags: { task: 'tap_channel' } })
  }
  return { track, onChannelError }
}

/** What `superviseChannel` needs from the process around it. */
interface ChannelSupervision {
  /** True once the process has asked the channel to stop (SIGTERM). */
  stopRequested: () => boolean
  exit: (code: number) => void
  onError: (err: unknown) => void
  onStopped: () => void
}

/**
 * Runs the Tap channel until it stops. A channel that ends without a stop request, or fails to start,
 * exits non-zero so the platform restarts the indexer instead of reporting ready with no consumer.
 */
export async function superviseChannel(channel: { start(): Promise<void> }, o: ChannelSupervision): Promise<void> {
  let failure: { err: unknown } | undefined
  try {
    await channel.start()
  } catch (err) {
    failure = { err }
  }
  o.onStopped()
  if (failure) {
    o.onError(failure.err)
    o.exit(1)
    return
  }
  if (o.stopRequested()) {
    o.exit(0)
    return
  }
  o.onError(new Error('tap channel ended without a stop request'))
  o.exit(1)
}
