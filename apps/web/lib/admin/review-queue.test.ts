import { describe, expect, it } from 'vitest'
import { isQueue } from './review-queue'

describe('isQueue', () => {
  it('accepts queue names and nothing inherited from Object.prototype', () => {
    expect(isQueue('unreviewed')).toBe(true)
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) expect(isQueue(name)).toBe(false)
  })
})
