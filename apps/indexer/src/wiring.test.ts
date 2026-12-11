import { describe, expect, it, vi } from 'vitest'
import type { RecordEvent, IdentityEvent } from '@atproto/tap'
import type { IndexWrites } from './handlers.js'
import { createIndexer, createTracker, superviseChannel } from './wiring.js'

function harness(stopRequested: boolean) {
  const exits: number[] = []
  const errors: unknown[] = []
  let stoppedCalls = 0
  return {
    exits,
    errors,
    stoppedCalls: () => stoppedCalls,
    opts: {
      stopRequested: () => stopRequested,
      exit: (code: number) => { exits.push(code) },
      onError: (err: unknown) => { errors.push(err) },
      onStopped: () => { stoppedCalls++ },
    },
  }
}

describe('superviseChannel', () => {
  it('exits non-zero when the channel returns without a stop request', async () => {
    const h = harness(false)
    await superviseChannel({ start: async () => {} }, h.opts)
    expect(h.exits).toEqual([1])
    expect(h.errors).toEqual([expect.any(Error)])
    expect(h.stoppedCalls()).toBe(1)
  })

  it('exits non-zero and reports the error when the channel start rejects', async () => {
    const h = harness(false)
    const boom = new Error('boom')
    await superviseChannel({ start: async () => { throw boom } }, h.opts)
    expect(h.errors).toEqual([boom])
    expect(h.exits).toEqual([1])
  })

  it('exits zero when the channel stops after a SIGTERM stop request', async () => {
    const h = harness(true)
    await superviseChannel({ start: async () => {} }, h.opts)
    expect(h.exits).toEqual([0])
  })
})

function trackerDeps() {
  return {
    health: { markEvent: vi.fn(), markFailure: vi.fn() },
    metrics: { inc: vi.fn() },
    log: { warn: vi.fn(), error: vi.fn() },
    errors: { captureException: vi.fn() },
  }
}

/** A Postgres error with a SQLSTATE code, as `pg` attaches it. */
function pgError(code: string): Error {
  return Object.assign(new Error(`postgres ${code}`), { code })
}

describe('createTracker', () => {
  it('marks the event ok and counts it when the handler succeeds', async () => {
    const d = trackerDeps()
    const { track } = createTracker(d)
    await track('record', 7, async () => {})
    expect(d.health.markEvent).toHaveBeenCalledWith(7)
    expect(d.health.markFailure).not.toHaveBeenCalled()
    expect(d.metrics.inc).toHaveBeenCalledWith('indexer_events_total', { type: 'record', result: 'ok' })
    expect(d.log.error).not.toHaveBeenCalled()
    expect(d.errors.captureException).not.toHaveBeenCalled()
  })

  it('rethrows a handler failure so the event is not acked, and reports it once', async () => {
    const d = trackerDeps()
    const { track } = createTracker(d)
    const boom = new Error('boom')
    await expect(track('identity', 8, async () => { throw boom })).rejects.toBe(boom)
    expect(d.health.markEvent).not.toHaveBeenCalled()
    expect(d.health.markFailure).toHaveBeenCalledOnce()
    expect(d.metrics.inc).toHaveBeenCalledWith('indexer_events_total', { type: 'identity', result: 'error' })
    expect(d.log.error).toHaveBeenCalledWith('event handling failed', { type: 'identity', eventId: 8, err: boom })
    expect(d.errors.captureException).toHaveBeenCalledWith(boom, { tags: { task: 'tap_event', event_type: 'identity' } })
  })

  it('acks and drops a Postgres data error (SQLSTATE 22) with a warning instead of retrying it forever', async () => {
    const d = trackerDeps()
    const { track } = createTracker(d)
    const bad = pgError('22001')
    await expect(track('record', 9, async () => { throw bad })).resolves.toBeUndefined()
    expect(d.health.markEvent).toHaveBeenCalledWith(9)
    expect(d.health.markFailure).not.toHaveBeenCalled()
    expect(d.metrics.inc).toHaveBeenCalledWith('indexer_events_total', { type: 'record', result: 'dropped' })
    expect(d.log.warn).toHaveBeenCalledWith('event dropped: Postgres rejected its data', { type: 'record', eventId: 9, err: bad })
    expect(d.errors.captureException).toHaveBeenCalledWith(bad, { tags: { task: 'tap_event_dropped', event_type: 'record' } })
  })

  it('acks and drops a row too large for an index (SQLSTATE 54000) instead of retrying it forever', async () => {
    const d = trackerDeps()
    const { track } = createTracker(d)
    const tooLarge = pgError('54000')
    await expect(track('record', 12, async () => { throw tooLarge })).resolves.toBeUndefined()
    expect(d.health.markEvent).toHaveBeenCalledWith(12)
    expect(d.metrics.inc).toHaveBeenCalledWith('indexer_events_total', { type: 'record', result: 'dropped' })
    expect(d.errors.captureException).toHaveBeenCalledWith(tooLarge, { tags: { task: 'tap_event_dropped', event_type: 'record' } })
  })

  it('does not drop a Postgres error outside class 22, such as a constraint violation', async () => {
    const d = trackerDeps()
    const { track } = createTracker(d)
    const conflict = pgError('23505')
    await expect(track('record', 10, async () => { throw conflict })).rejects.toBe(conflict)
    expect(d.health.markEvent).not.toHaveBeenCalled()
    expect(d.errors.captureException).toHaveBeenCalledOnce()
  })

  it('skips a channel error whose cause was already reported by track', async () => {
    const d = trackerDeps()
    const { track, onChannelError } = createTracker(d)
    const boom = new Error('boom')
    await expect(track('record', 11, async () => { throw boom })).rejects.toBe(boom)
    onChannelError(new Error('Failed to process event 11', { cause: boom }))
    expect(d.errors.captureException).toHaveBeenCalledOnce()
    expect(d.log.error).toHaveBeenCalledOnce()
  })

  it('reports a channel error whose cause was not reported by track', async () => {
    const d = trackerDeps()
    const { onChannelError } = createTracker(d)
    const parse = new Error('Failed to parse message')
    onChannelError(new Error('Failed to parse message wrapper', { cause: parse }))
    expect(d.errors.captureException).toHaveBeenCalledWith(expect.any(Error), { tags: { task: 'tap_channel' } })
    expect(d.log.error).toHaveBeenCalledWith('tap error', { err: expect.any(Error) })
  })
})

function fakeDb(): IndexWrites {
  return {
    upsertImage: vi.fn(), deleteImage: vi.fn(), upsertProfile: vi.fn(), deleteProfile: vi.fn(),
    upsertClaim: vi.fn(), deleteClaim: vi.fn(), upsertProfileLink: vi.fn(), deleteProfileLink: vi.fn(), setRepoStatus: vi.fn(), purgeImages: vi.fn(),
  } as unknown as IndexWrites
}

/** The ack callback the channel passes to `onEvent`. */
const opts = () => ({ signal: new AbortController().signal, ack: vi.fn(async () => {}) })

describe('createIndexer with a fake channel', () => {
  it('routes identity events to setRepoStatus and acks after the write', async () => {
    const db = fakeDb()
    const indexer = createIndexer(db, vi.fn())
    const evt: IdentityEvent = { id: 1, type: 'identity', did: 'did:plc:a', handle: 'a.test', isActive: false, status: 'takendown' } as IdentityEvent
    const o = opts()
    await indexer.onEvent(evt, o)
    expect(db.setRepoStatus).toHaveBeenCalledWith('did:plc:a', 'a.test', false, 'takendown')
    expect(o.ack).toHaveBeenCalledOnce()
  })

  it('routes record events to handleRecord and acks after the write', async () => {
    const db = fakeDb()
    const indexer = createIndexer(db, vi.fn())
    const evt: RecordEvent = { id: 2, type: 'record', action: 'delete', did: 'did:plc:a', rev: 'r', collection: 'app.bsky.actor.link', rkey: '3l', live: true }
    const o = opts()
    await indexer.onEvent(evt, o)
    expect(db.deleteProfileLink).toHaveBeenCalledWith('did:plc:a', '3l')
    expect(o.ack).toHaveBeenCalledOnce()
  })

  it('does not ack an event whose write failed, so Tap redelivers it', async () => {
    const db = { ...fakeDb(), setRepoStatus: vi.fn(async () => { throw new Error('db down') }) } as unknown as IndexWrites
    const onError = vi.fn()
    const indexer = createIndexer(db, onError)
    const evt: IdentityEvent = { id: 3, type: 'identity', did: 'did:plc:a', handle: 'a.test', isActive: true, status: 'active' } as IdentityEvent
    const o = opts()
    await expect(indexer.onEvent(evt, o)).rejects.toThrow('db down')
    expect(o.ack).not.toHaveBeenCalled()
  })

  it('passes channel errors to the onError callback', () => {
    const onError = vi.fn()
    const indexer = createIndexer(fakeDb(), onError)
    const err = new Error('channel')
    indexer.onError(err)
    expect(onError).toHaveBeenCalledWith(err)
  })

  it('wraps each handler with the track callback', async () => {
    const track = vi.fn(async (_type: 'identity' | 'record', _id: number, run: () => Promise<void>) => run())
    const indexer = createIndexer(fakeDb(), vi.fn(), track)
    const evt: RecordEvent = { id: 4, type: 'record', action: 'delete', did: 'did:plc:a', rev: 'r', collection: 'app.bsky.actor.link', rkey: '3l', live: true }
    await indexer.onEvent(evt, opts())
    expect(track).toHaveBeenCalledWith('record', 4, expect.any(Function))
  })
})
