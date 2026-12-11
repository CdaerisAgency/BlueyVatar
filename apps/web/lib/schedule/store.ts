import type pg from 'pg'
import { emptyHolidaySettings, parseHolidaySettings, parseSchedule, type HolidaySettings, type Schedule } from '@blueyvatar/core'
import { singleton } from '../pool'

/** One account's avatar calendar (migration 0044). A missing row means no calendar. */
export type ScheduleState = 'idle' | 'applied' | 'failed'
export type ScheduleRow = {
  did: string
  schedule: Schedule
  /** Holiday country, region and picks (migration 0045, issue #220). */
  holidays: HolidaySettings
  timezone: string
  nextChangeAt: Date | null
  state: ScheduleState
  appliedImage: string | null
  appliedDefault: string | null
  prevDefault: string | null
  prevLookSource: string | null
  lastError: string | null
}

export type SchedulePatch = Partial<Omit<ScheduleRow, 'did'>>

export interface ScheduleStore {
  get(did: string): Promise<ScheduleRow | null>
  /** Merge the given fields into the row, creating it when missing (a new row needs `timezone`). */
  patch(did: string, fields: SchedulePatch): Promise<ScheduleRow>
  /**
   * Read-modify-write one row in a single step. `change` sees the stored row and returns the fields to set, or null to
   * leave it alone. Resolves to null when the account has no calendar. Edits to different fields cannot overwrite each other.
   */
  update(did: string, change: (row: ScheduleRow) => SchedulePatch | null): Promise<ScheduleRow | null>
  /**
   * Claims a due row: when next_change_at is set and not after `now`, moves it to `until` and returns true.
   * Two overlapping ticks for one account cannot both get true.
   */
  lease(did: string, now: Date, until: Date): Promise<boolean>
  delete(did: string): Promise<void>
}

const blank = (did: string, timezone: string): ScheduleRow => ({
  did, schedule: { dates: [], weekly: [] }, holidays: emptyHolidaySettings(), timezone, nextChangeAt: null, state: 'idle',
  appliedImage: null, appliedDefault: null, prevDefault: null, prevLookSource: null, lastError: null,
})

export function memoryScheduleStore(): ScheduleStore & { rows: Map<string, ScheduleRow> } {
  const rows = new Map<string, ScheduleRow>()
  const copy = (r: ScheduleRow): ScheduleRow => ({ ...r, schedule: parseSchedule(r.schedule), holidays: parseHolidaySettings(r.holidays) })
  return {
    rows,
    async get(did) {
      const r = rows.get(did)
      return r ? copy(r) : null
    },
    async patch(did, fields) {
      const base = rows.get(did) ?? blank(did, fields.timezone ?? '')
      const next = { ...base, ...fields, did }
      rows.set(did, next)
      return copy(next)
    },
    async update(did, change) {
      const r = rows.get(did)
      if (!r) return null
      const fields = change(copy(r))
      if (!fields) return copy(r)
      const next = { ...r, ...fields, did }
      rows.set(did, next)
      return copy(next)
    },
    async lease(did, now, until) {
      const r = rows.get(did)
      if (!r || !r.nextChangeAt || r.nextChangeAt > now) return false
      rows.set(did, { ...r, nextChangeAt: until })
      return true
    },
    async delete(did) {
      rows.delete(did)
    },
  }
}

const COLUMNS: Record<keyof Omit<ScheduleRow, 'did'>, string> = {
  schedule: 'schedule', holidays: 'holidays', timezone: 'timezone', nextChangeAt: 'next_change_at', state: 'state', appliedImage: 'applied_image',
  appliedDefault: 'applied_default', prevDefault: 'prev_default', prevLookSource: 'prev_look_source', lastError: 'last_error',
}

const SELECT = `SELECT did, schedule, holidays, timezone, next_change_at, state, applied_image, applied_default, prev_default, prev_look_source, last_error
  FROM avatar_schedule WHERE did = $1`

type DbRow = Record<string, unknown>
const fromDb = (r: DbRow): ScheduleRow => ({
  did: r.did as string,
  schedule: parseSchedule(r.schedule),
  holidays: parseHolidaySettings(r.holidays),
  timezone: r.timezone as string,
  nextChangeAt: (r.next_change_at as Date | null) ?? null,
  state: r.state as ScheduleState,
  appliedImage: (r.applied_image as string | null) ?? null,
  appliedDefault: (r.applied_default as string | null) ?? null,
  prevDefault: (r.prev_default as string | null) ?? null,
  prevLookSource: (r.prev_look_source as string | null) ?? null,
  lastError: (r.last_error as string | null) ?? null,
})

type Exec = (sql: string, params: unknown[]) => Promise<unknown>

export function pgScheduleStore(pool: Pick<pg.Pool, 'query' | 'connect'>): ScheduleStore {
  /** Postgres checks NOT NULL on the INSERT half of an upsert before it resolves the conflict, so a patch without `timezone` is a plain UPDATE. */
  async function upsert(exec: Exec, did: string, fields: SchedulePatch): Promise<void> {
    const keys = (Object.keys(fields) as (keyof typeof COLUMNS)[]).filter((k) => k in COLUMNS)
    const cols = keys.map((k) => COLUMNS[k])
    const vals = keys.map((k) => (k === 'schedule' || k === 'holidays' ? JSON.stringify(fields[k]) : (fields[k] ?? null)))
    const mark = (c: string, i: number) => (c === 'schedule' || c === 'holidays' ? `$${i + 2}::jsonb` : `$${i + 2}`)
    if (fields.timezone === undefined) {
      const set = [...cols.map((c, i) => `${c} = ${mark(c, i)}`), 'updated_at = now()'].join(', ')
      const res = (await exec(`UPDATE avatar_schedule SET ${set} WHERE did = $1`, [did, ...vals])) as { rowCount?: number | null }
      if (!res.rowCount) throw new Error('avatar schedule row missing: a new row needs a timezone')
      return
    }
    const insert = ['did', ...cols].join(', ')
    const marks = ['$1', ...cols.map(mark)].join(', ')
    const set = [...cols.map((c) => `${c} = EXCLUDED.${c}`), 'updated_at = now()'].join(', ')
    await exec(`INSERT INTO avatar_schedule (${insert}) VALUES (${marks}) ON CONFLICT (did) DO UPDATE SET ${set}`, [did, ...vals])
  }
  const store: ScheduleStore = {
    async get(did) {
      const { rows } = await pool.query(SELECT, [did])
      return rows[0] ? fromDb(rows[0]) : null
    },
    async patch(did, fields) {
      await upsert((sql, params) => pool.query(sql, params), did, fields)
      return (await store.get(did))!
    },
    async update(did, change) {
      const client = await pool.connect()
      let broken = false
      try {
        await client.query('BEGIN')
        const { rows } = await client.query(`${SELECT} FOR UPDATE`, [did])
        const current = rows[0] ? fromDb(rows[0]) : null
        const fields = current && change(current)
        // The upsert's INSERT half checks NOT NULL timezone before it resolves the conflict, so the stored zone goes along.
        if (current && fields) await upsert((sql, params) => client.query(sql, params), did, { timezone: current.timezone, ...fields })
        await client.query('COMMIT')
        return fields ? fromDb((await client.query(SELECT, [did])).rows[0]) : current
      } catch (err) {
        // A failed ROLLBACK leaves the connection in an unknown transaction state: drop it, and keep the original error.
        await client.query('ROLLBACK').catch(() => { broken = true })
        throw err
      } finally {
        client.release(broken)
      }
    },
    async lease(did, now, until) {
      const r = await pool.query('UPDATE avatar_schedule SET next_change_at = $3, updated_at = now() WHERE did = $1 AND next_change_at IS NOT NULL AND next_change_at <= $2', [did, now, until])
      return (r.rowCount ?? 0) > 0
    },
    async delete(did) {
      await pool.query('DELETE FROM avatar_schedule WHERE did = $1', [did])
    },
  }
  return store
}

export function getScheduleStore(): ScheduleStore {
  return singleton('__bvSchedule', pgScheduleStore, memoryScheduleStore)
}
