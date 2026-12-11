import { beforeEach, describe, expect, it, vi } from 'vitest'

const getLockPool = vi.fn()
vi.mock('./pool', () => ({ getLockPool: () => getLockPool() }))
const warn = vi.fn()
vi.mock('./obs', () => ({ log: { warn: (...a: unknown[]) => warn(...a) } }))

import { LOCK_SLOW_MS, LOCK_WAIT_MS, OAuthLockUnavailableError, oauthRequestLock } from './oauth-lock'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A fake pg.Pool: `max` connections, connect() waits for a free one, transaction level advisory locks per key
 * (freed by COMMIT or ROLLBACK, or when the client is destroyed) and a lock_timeout that fails a waiter. */
function fakePool(max: number, opts: { connectFails?: boolean; lockFails?: boolean } = {}) {
  let used = 0
  const waiting: (() => void)[] = []
  const held = new Map<string, Promise<void>>()
  const released: boolean[] = []
  const queries: string[] = []
  /** Statements per client, in order of connect(). */
  const perClient: string[][] = []
  const clients: { emit: (e: string) => void; listeners: () => number }[] = []
  const pool = {
    connect: async () => {
      if (opts.connectFails) throw new Error('timeout exceeded when trying to connect')
      while (used >= max) await new Promise<void>((r) => waiting.push(r))
      used++
      const mine: (() => void)[] = []
      const mySql: string[] = []
      perClient.push(mySql)
      let inTx = false
      let timeoutMs = Infinity
      const handlers = new Set<() => void>()
      const client = {
        on: (_e: string, h: () => void) => handlers.add(h),
        removeListener: (_e: string, h: () => void) => handlers.delete(h),
        query: async (sql: string, params?: unknown[]) => {
          queries.push(sql)
          mySql.push(sql)
          const key = String(params?.[0])
          if (sql === 'BEGIN') {
            inTx = true
          } else if (sql.startsWith('SET LOCAL lock_timeout')) {
            if (!inTx) throw new Error('SET LOCAL outside a transaction')
            timeoutMs = Number(/'(\d+)ms'/.exec(sql)![1])
          } else if (sql === 'COMMIT' || sql === 'ROLLBACK') {
            inTx = false
            mine.pop()?.()
          } else if (sql.includes('pg_advisory_xact_lock')) {
            if (!inTx) throw new Error('xact lock outside a transaction')
            if (opts.lockFails) throw Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
            while (held.has(key)) {
              let timer: ReturnType<typeof setTimeout> | undefined
              const timedOut = new Promise<never>((_, rej) => {
                timer = setTimeout(() => rej(new Error('canceling statement due to lock timeout')), timeoutMs)
              })
              try {
                await Promise.race([held.get(key), timedOut])
              } finally {
                clearTimeout(timer)
              }
            }
            held.set(key, new Promise<void>((r) => mine.push(() => (held.delete(key), r()))))
          }
          return { rows: [] }
        },
        release: (destroy?: boolean) => {
          released.push(destroy === true)
          mine.splice(0).forEach((f) => f())
          used--
          waiting.shift()?.()
        },
      }
      clients.push({ emit: () => handlers.forEach((h) => h()), listeners: () => handlers.size })
      return client
    },
  }
  return { pool, released, queries, perClient, clients, inUse: () => used }
}

describe('oauthRequestLock without a pool', () => {
  beforeEach(() => {
    getLockPool.mockReset().mockReturnValue(null)
    warn.mockReset()
  })

  it('serializes concurrent calls for the same key', async () => {
    const marks: string[] = []
    const run = (n: string) =>
      oauthRequestLock('did:plc:x', async () => {
        marks.push(`s${n}`)
        await sleep(50)
        marks.push(`e${n}`)
      })
    await Promise.all([run('1'), run('2')])
    expect(marks).toEqual(['s1', 'e1', 's2', 'e2'])
  })

  it('runs different keys in parallel', async () => {
    const marks: string[] = []
    const run = (name: string) =>
      oauthRequestLock(name, async () => {
        marks.push(`s${name}`)
        await sleep(50)
        marks.push(`e${name}`)
      })
    await Promise.all([run('a'), run('b')])
    expect(marks.slice(0, 2).sort()).toEqual(['sa', 'sb'])
  })

  it('keeps the chain going after a failed call', async () => {
    const first = oauthRequestLock('k', async () => {
      throw new Error('boom')
    })
    const second = oauthRequestLock('k', () => 'ok')
    await expect(first).rejects.toThrow('boom')
    await expect(second).resolves.toBe('ok')
  })

  it('falls back to in-process lock without a pool', async () => {
    await expect(oauthRequestLock('did:plc:x', () => 42)).resolves.toBe(42)
  })
})

describe('oauthRequestLock with a Postgres pool', () => {
  beforeEach(() => {
    getLockPool.mockReset()
    warn.mockReset()
  })

  it('takes a transaction level advisory lock and releases it', async () => {
    const f = fakePool(2)
    getLockPool.mockReturnValue(f.pool)
    await expect(oauthRequestLock('@atproto-oauth-client-did:plc:x', () => 'v')).resolves.toBe('v')
    const waits = f.queries.map((q) => /lock_timeout = '(\d+)ms'/.exec(q)?.[1]).filter((w): w is string => w !== undefined).map(Number)
    expect(waits.length).toBeGreaterThan(0)
    expect(waits.every((ms) => ms <= LOCK_WAIT_MS)).toBe(true)
    expect(f.queries.filter((q) => q.includes('pg_advisory_xact_lock'))).toHaveLength(1)
    expect(f.queries.some((q) => q.includes('pg_advisory_lock') || q.includes('pg_advisory_unlock'))).toBe(false)
    expect(f.released).toEqual([false])
    expect(f.inUse()).toBe(0)
  })

  it('takes and frees the lock inside one transaction on one client, so a pooler cannot split them', async () => {
    const f = fakePool(4)
    getLockPool.mockReturnValue(f.pool)
    await Promise.all(['a', 'b'].map((k) => oauthRequestLock(k, async () => sleep(5))))
    expect(f.perClient).toHaveLength(2)
    for (const sql of f.perClient) {
      expect(sql[0]).toBe('BEGIN')
      expect(sql[1]).toMatch(/^SET LOCAL lock_timeout/)
      expect(sql[2]).toContain('pg_advisory_xact_lock')
      expect(sql[3]).toBe('COMMIT')
      expect(sql).toHaveLength(4)
    }
  })

  it('makes a waiter give up at the turn wait while another holder keeps the lock, then lets the holder finish', async () => {
    vi.useFakeTimers()
    try {
      const f = fakePool(4)
      getLockPool.mockReturnValue(f.pool)
      let finish!: () => void
      const holder = oauthRequestLock('k', () => new Promise<string>((r) => (finish = () => r('held'))))
      await vi.advanceTimersByTimeAsync(0)
      const fn = vi.fn(async () => 'ran')
      const waiter = oauthRequestLock('k', fn)
      const outcome = Promise.resolve(waiter).then(
        () => 'ok',
        (e: unknown) => e,
      )
      await vi.advanceTimersByTimeAsync(LOCK_WAIT_MS - 1)
      expect(f.released).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(await outcome).toBeInstanceOf(OAuthLockUnavailableError)
      expect(fn).not.toHaveBeenCalled()
      expect(f.released).toEqual([])
      expect(f.inUse()).toBe(1)
      finish()
      await expect(holder).resolves.toBe('held')
      expect(f.released).toEqual([false])
      expect(f.inUse()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('serializes concurrent calls for the same key across the pool', async () => {
    const f = fakePool(4)
    getLockPool.mockReturnValue(f.pool)
    const marks: string[] = []
    const run = (n: string) =>
      oauthRequestLock('k', async () => {
        marks.push(`s${n}`)
        await sleep(30)
        marks.push(`e${n}`)
      })
    await Promise.all([run('1'), run('2')])
    expect(marks).toEqual(['s1', 'e1', 's2', 'e2'])
  })

  it('does not deadlock when the lock pool has one connection and fn needs the main pool', async () => {
    const lock = fakePool(1)
    const main = fakePool(1)
    getLockPool.mockReturnValue(lock.pool)
    const store = async () => {
      const c = await main.pool.connect()
      await sleep(5)
      c.release()
      return 'got'
    }
    const results = await Promise.race([
      Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => oauthRequestLock(n, store))),
      sleep(2000).then(() => 'hung' as const),
    ])
    expect(results).toEqual(['got', 'got', 'got', 'got', 'got', 'got'])
    expect(lock.inUse()).toBe(0)
    expect(main.inUse()).toBe(0)
  })

  it('throws OAuthLockUnavailableError and does not run fn when the lock pool cannot connect', async () => {
    getLockPool.mockReturnValue(fakePool(1, { connectFails: true }).pool)
    const fn = vi.fn(() => 'ran')
    await expect(oauthRequestLock('did:plc:x', fn)).rejects.toBeInstanceOf(OAuthLockUnavailableError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('throws OAuthLockUnavailableError, does not run fn and drops the connection when lock_timeout fires', async () => {
    const f = fakePool(1, { lockFails: true })
    getLockPool.mockReturnValue(f.pool)
    const fn = vi.fn(() => 'ran')
    await expect(oauthRequestLock('did:plc:x', fn)).rejects.toBeInstanceOf(OAuthLockUnavailableError)
    expect(fn).not.toHaveBeenCalled()
    expect(f.released).toEqual([true])
    expect(f.inUse()).toBe(0)
    expect(warn).toHaveBeenCalledWith('oauth lock wait failed', expect.objectContaining({ reason: 'lock', errorName: 'Error', code: '55P03' }))
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/did:plc|lock timeout/)
  })

  it('logs a connect failure with its reason and no key', async () => {
    getLockPool.mockReturnValue(fakePool(1, { connectFails: true }).pool)
    await Promise.resolve(oauthRequestLock('did:plc:x', () => 'ran')).catch(() => {})
    expect(warn).toHaveBeenCalledWith('oauth lock wait failed', expect.objectContaining({ reason: 'connect', waitedMs: expect.any(Number) }))
    expect(JSON.stringify(warn.mock.calls)).not.toContain('did:plc')
  })

  it('logs nothing when the lock is quick', async () => {
    getLockPool.mockReturnValue(fakePool(2).pool)
    await oauthRequestLock('did:plc:x', () => 'v')
    expect(warn).not.toHaveBeenCalled()
  })

  it('logs a slow wait that succeeds and a slow hold, without the key', async () => {
    vi.useFakeTimers()
    try {
      const f = fakePool(4)
      getLockPool.mockReturnValue(f.pool)
      let finish!: () => void
      const holder = oauthRequestLock('did:plc:x', () => new Promise<void>((r) => (finish = r)))
      await vi.advanceTimersByTimeAsync(0)
      const waiter = oauthRequestLock('did:plc:x', () => 'ran')
      await vi.advanceTimersByTimeAsync(LOCK_SLOW_MS + 500)
      finish()
      await holder
      await expect(waiter).resolves.toBe('ran')
      expect(warn).toHaveBeenCalledWith('oauth lock slow', expect.objectContaining({ phase: 'hold', heldMs: LOCK_SLOW_MS + 500 }))
      expect(warn).toHaveBeenCalledWith('oauth lock slow', expect.objectContaining({ phase: 'wait', lockMs: LOCK_SLOW_MS + 500 }))
      expect(JSON.stringify(warn.mock.calls)).not.toContain('did:plc')
    } finally {
      vi.useRealTimers()
    }
  })

  it('survives a client error event while fn runs and destroys that client on release', async () => {
    const f = fakePool(1)
    getLockPool.mockReturnValue(f.pool)
    await expect(
      oauthRequestLock('k', async () => {
        expect(f.clients[0]!.listeners()).toBe(1)
        f.clients[0]!.emit('error')
        return 'done'
      }),
    ).resolves.toBe('done')
    expect(f.released).toEqual([true])
    expect(f.clients[0]!.listeners()).toBe(0)
    expect(f.inUse()).toBe(0)
  })

  it('releases the lock and the client when fn throws', async () => {
    const f = fakePool(1)
    getLockPool.mockReturnValue(f.pool)
    await expect(
      oauthRequestLock('k', async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(f.queries.at(-1)).toBe('COMMIT')
    expect(f.released).toEqual([false])
    expect(f.inUse()).toBe(0)
    await expect(oauthRequestLock('k', () => 'again')).resolves.toBe('again')
  })
})

describe('oauthRequestLock with several waiters on one account', () => {
  it('lets another account through while the first account has waiters on the database', async () => {
    const f = fakePool(2)
    getLockPool.mockReset()
    getLockPool.mockReturnValue(f.pool)
    let finish!: () => void
    const holder = oauthRequestLock('acct-a', () => new Promise<void>((r) => (finish = r)))
    const waiters = [1, 2, 3].map(() => oauthRequestLock('acct-a', () => 'a'))
    await sleep(20)
    const other = await Promise.race([oauthRequestLock('acct-b', () => 'b'), sleep(1000).then(() => 'stuck' as const)])
    expect(other).toBe('b')
    finish()
    await holder
    await Promise.allSettled(waiters)
    expect(f.inUse()).toBe(0)
  })
})
