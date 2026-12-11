import { describe, expect, it, vi } from 'vitest'
import { emptyHolidaySettings } from '@blueyvatar/core'
import type pg from 'pg'
import { pgScheduleStore } from './store'
import { testDbUrl, useSchema } from '../testing/pg-schema'

const did = 'did:plc:sched'

// A pg-shaped pool whose connect() hands out one client. The client records every statement, and its INSERT
// (the upsert) and ROLLBACK can be made to throw.
function fakeConnection(opts: { upsertError?: Error; rollbackError?: Error } = {}) {
  const sql: string[] = []
  const release = vi.fn()
  const row = {
    did, schedule: { dates: [], weekly: [] }, holidays: emptyHolidaySettings(), timezone: 'UTC', next_change_at: null,
    state: 'idle', applied_image: null, applied_default: null, prev_default: null, prev_look_source: null, last_error: null,
  }
  const client = {
    query: async (text: string) => {
      sql.push(text)
      if (text.startsWith('INSERT') && opts.upsertError) throw opts.upsertError
      if (text === 'ROLLBACK' && opts.rollbackError) throw opts.rollbackError
      return { rows: text.startsWith('SELECT') ? [row] : [] }
    },
    release,
  }
  const pool = { connect: async () => client, query: async () => ({ rows: [row] }) }
  return { pool: pool as never as Pick<pg.Pool, 'query' | 'connect'>, sql, release }
}

describe('pgScheduleStore.update transaction handling (fake client)', () => {
  it('runs the read-modify-write in one transaction and releases the client healthy', async () => {
    const conn = fakeConnection()
    await pgScheduleStore(conn.pool).update(did, () => ({ state: 'applied' }))
    expect(conn.sql[0]).toBe('BEGIN')
    expect(conn.sql[1]).toMatch(/ FOR UPDATE$/)
    expect(conn.sql[2]).toMatch(/^INSERT INTO avatar_schedule /)
    expect(conn.sql[3]).toBe('COMMIT')
    expect(conn.release).toHaveBeenCalledTimes(1)
    expect(conn.release).not.toHaveBeenCalledWith(true)
  })

  it('rethrows the original error after ROLLBACK, and releases the client healthy', async () => {
    const boom = new Error('upsert failed')
    const conn = fakeConnection({ upsertError: boom })
    await expect(pgScheduleStore(conn.pool).update(did, () => ({ state: 'failed' }))).rejects.toBe(boom)
    expect(conn.sql).toContain('ROLLBACK')
    expect(conn.release).toHaveBeenCalledTimes(1)
    expect(conn.release).not.toHaveBeenCalledWith(true)
  })

  it('keeps the original error when ROLLBACK also fails, and releases the client as broken', async () => {
    const boom = new Error('upsert failed')
    const conn = fakeConnection({ upsertError: boom, rollbackError: new Error('connection lost') })
    await expect(pgScheduleStore(conn.pool).update(did, () => ({ state: 'failed' }))).rejects.toBe(boom)
    expect(conn.release).toHaveBeenCalledWith(true)
  })
})

describe.skipIf(!testDbUrl)('pgScheduleStore.update against Postgres', () => {
  const pool = useSchema('sched', { migrations: ['0044_avatar_schedule', '0045_avatar_schedule_holidays'] })
  const store = pgScheduleStore(pool)

  it('resolves to null and writes nothing when the account has no row', async () => {
    expect(await store.update(did, () => ({ state: 'applied' }))).toBeNull()
    expect(await store.get(did)).toBeNull()
  })

  it('leaves the row alone when change returns null', async () => {
    await store.patch(did, { timezone: 'UTC', lastError: 'kept' })
    const r = await store.update(did, () => null)
    expect(r?.lastError).toBe('kept')
    expect((await store.get(did))?.lastError).toBe('kept')
  })

  it('saves fields on an existing row without re-sending timezone', async () => {
    await store.patch(did, { timezone: 'UTC' })
    await store.update(did, () => ({ state: 'applied' }))
    expect((await store.get(did))?.state).toBe('applied')
  })

  it('does not lose appends made at the same time', async () => {
    await store.patch(did, { timezone: 'UTC', lastError: '' })
    await Promise.all(Array.from({ length: 10 }, (_, i) => store.update(did, (row) => ({ lastError: `${row.lastError ?? ''}${i},` }))))
    const ids = ((await store.get(did))?.lastError ?? '').split(',').filter(Boolean).map(Number).sort((a, b) => a - b)
    expect(ids).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })
})

describe.skipIf(!testDbUrl)('pgScheduleStore.patch against Postgres', () => {
  const pool = useSchema('schedpatch', { migrations: ['0044_avatar_schedule', '0045_avatar_schedule_holidays'] })
  const store = pgScheduleStore(pool)

  it('updates an existing row from a patch that leaves out timezone', async () => {
    await store.patch(did, { timezone: 'Europe/Paris' })
    const r = await store.patch(did, { state: 'failed', lastError: 'boom', holidays: emptyHolidaySettings() })
    expect(r).toMatchObject({ timezone: 'Europe/Paris', state: 'failed', lastError: 'boom' })
  })

  it('refuses to create a row without a timezone', async () => {
    const fresh = 'did:plc:schedfresh'
    await expect(store.patch(fresh, { state: 'idle' })).rejects.toThrow(/needs a timezone/)
    expect(await store.get(fresh)).toBeNull()
  })
})
