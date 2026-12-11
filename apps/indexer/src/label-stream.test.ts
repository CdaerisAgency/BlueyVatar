import { cborEncode } from '@atproto/common'
import { describe, expect, it } from 'vitest'
import { parseLabelMessage } from './label-stream.js'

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
