import { describe, expect, it } from 'vitest'
import { superviseChannel } from './wiring.js'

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
