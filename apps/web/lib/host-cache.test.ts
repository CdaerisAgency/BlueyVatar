import { describe, expect, it } from 'vitest'
import { TtlCache } from './host-cache'

describe('TtlCache', () => {
  it('expires entries, caches misses, and evicts the oldest', () => {
    let t = 0
    const c = new TtlCache<string | null>(100, 2, () => t)
    c.set('a', 'x')
    c.set('m', null)
    expect(c.get('m')).toEqual({ value: null })
    c.set('b', 'y')
    expect(c.get('a')).toBeUndefined()
    t = 101
    expect(c.get('m')).toBeUndefined()
  })
})
