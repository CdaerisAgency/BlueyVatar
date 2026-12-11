import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { cborEncode } from '@atproto/common'
import type { IdResolver } from '@atproto/identity'
import { describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { parseLabelMessage, wsLabelSource } from './label-stream.js'

/** One event-stream message: a DAG-CBOR header followed by a DAG-CBOR body. */
const message = (header: object, body: object) => Buffer.concat([cborEncode(header), cborEncode(body)])

const LABEL = { src: 'did:plc:labeler', uri: 'at://did:plc:x/app.bsky.feed.post/1', val: 'nsfw', cts: '2024-01-01T00:00:00.000Z' }

describe('parseLabelMessage', () => {
  it('returns the seq and labels of a #labels frame', () => {
    expect(parseLabelMessage(message({ op: 1, t: '#labels' }, { seq: 5, labels: [LABEL] }))).toEqual({ seq: 5, labels: [LABEL] })
  })

  it('ignores frames that are not #labels', () => {
    expect(parseLabelMessage(message({ op: 1, t: '#info' }, { name: 'OutdatedCursor' }))).toBeNull()
  })

  it('ignores a #labels frame without a seq or labels array', () => {
    expect(parseLabelMessage(message({ op: 1, t: '#labels' }, { seq: 5 }))).toBeNull()
  })

  it('throws the server error from an error frame', () => {
    expect(() => parseLabelMessage(message({ op: -1 }, { error: 'FutureCursor' }))).toThrow('FutureCursor')
  })
})

describe('wsLabelSource', () => {
  it('pauses the socket instead of dropping frames when the consumer falls behind', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await once(wss, 'listening')
    const { port } = wss.address() as AddressInfo
    wss.on('connection', (sock) => {
      for (let seq = 1; seq <= 1100; seq++) sock.send(message({ op: 1, t: '#labels' }, { seq, labels: [LABEL] }))
      sock.close()
    })
    const resolver = { did: { resolve: async () => ({ service: [{ id: '#atproto_labeler', type: 'AtprotoLabeler', serviceEndpoint: `http://127.0.0.1:${port}` }] }) } } as unknown as IdResolver
    const seqs: number[] = []
    try {
      for await (const frame of wsLabelSource('did:plc:labeler', resolver)(0)) {
        seqs.push(frame.seq)
        // Queue depth is internal and no event reports it, so a real wait lets the socket fill the queue before the consumer drains it.
        if (seqs.length === 1) {
          const { promise, resolve } = Promise.withResolvers<void>()
          setTimeout(resolve, 200)
          await promise
        }
      }
    } finally {
      wss.close()
    }
    expect(seqs).toEqual(Array.from({ length: 1100 }, (_, i) => i + 1))
  })
})
