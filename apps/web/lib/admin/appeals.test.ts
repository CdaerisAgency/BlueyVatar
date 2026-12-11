import { readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { decideAppeal } from './appeals'

const url = process.env.TEST_DATABASE_URL
const schema = `t_appeals_${process.pid}_${Date.now()}`
const sql = (f: string) => readFileSync(new URL(`../../../../db/migrations/${f}`, import.meta.url), 'utf8')
const purge = vi.fn(async () => true)
const ACTOR = 'did:plc:reviewera'
const DECIDER = 'did:plc:reviewerb'
const TAKEDOWN_AT = '2026-02-01T10:00:00Z'

describe.skipIf(!url)('overturning an appeal reverses only what the appealed action did', () => {
  let pool: pg.Pool
  let n = 0
  const did = () => `did:plc:appealsubject${++n}`
  const cid = () => `bafyappeal${String(++n).padStart(8, '0')}`

  /** Records an action the way the case writer does, then opens an appeal on it. */
  async function appealOn(action: string, targetDid: string, targetCid: string | null, createdAt?: string): Promise<number> {
    const a = await pool.query<{ id: string }>(
      'INSERT INTO admin_actions (actor, action, target_did, target_cid, created_at) VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now())) RETURNING id',
      [ACTOR, action, targetDid, targetCid, createdAt ?? null],
    )
    const p = await pool.query<{ id: string }>(
      "INSERT INTO appeals (did, action_id, statement) VALUES ($1, $2, 'I disagree') RETURNING id",
      [targetDid, a.rows[0]!.id],
    )
    return Number(p.rows[0]!.id)
  }

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: url })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    await admin.end()
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
    for (const f of readdirSync(new URL('../../../../db/migrations/', import.meta.url)).filter((x) => x.endsWith('.sql')).sort()) await pool.query(sql(f))
  })
  afterAll(async () => {
    await pool?.query(`DROP SCHEMA ${schema} CASCADE`)
    await pool?.end()
  })

  it('a block appeal lifts only the blocked image it was about', async () => {
    const d = did()
    const [a, b] = [cid(), cid()]
    await pool.query("INSERT INTO blocked_images (did, cid, reason, blocked_by, kind) VALUES ($1, $2, 'r', $3, 'takedown'), ($1, $4, 'r', $3, 'takedown')", [d, a, ACTOR, b])
    const appealId = await appealOn('block_image', d, a)
    expect((await decideAppeal(pool, purge, DECIDER, appealId, 'overturned', 'ok')).ok).toBe(true)
    const rows = await pool.query<{ cid: string; unblocked_at: Date | null }>('SELECT cid, unblocked_at FROM blocked_images WHERE did = $1', [d])
    expect(Object.fromEntries(rows.rows.map((r) => [r.cid, r.unblocked_at !== null]))).toEqual({ [a]: true, [b]: false })
  })

  it('a rating appeal restores only the image rating it was about', async () => {
    const d = did()
    const [a, b] = [cid(), cid()]
    await pool.query("INSERT INTO images (did, rkey, cid, mime_type, rating, created_at) VALUES ($1, 'r1', $2, 'image/png', 'x', now()), ($1, 'r2', $3, 'image/png', 'x', now())", [d, a, b])
    await pool.query("INSERT INTO rating_overrides (did, cid, rating, prior_rating, set_by) VALUES ($1, $2, 'x', 'g', $4), ($1, $3, 'x', 'g', $4)", [d, a, b, ACTOR])
    const appealId = await appealOn('rating_change', d, a)
    expect((await decideAppeal(pool, purge, DECIDER, appealId, 'overturned', 'ok')).ok).toBe(true)
    const overrides = await pool.query<{ cid: string; lifted_at: Date | null }>('SELECT cid, lifted_at FROM rating_overrides WHERE did = $1', [d])
    expect(Object.fromEntries(overrides.rows.map((r) => [r.cid, r.lifted_at !== null]))).toEqual({ [a]: true, [b]: false })
    const ratings = await pool.query<{ cid: string; rating: string }>('SELECT cid, rating FROM images WHERE did = $1', [d])
    expect(Object.fromEntries(ratings.rows.map((r) => [r.cid, r.rating]))).toEqual({ [a]: 'g', [b]: 'x' })
  })

  it('a takedown appeal unblocks only the images that takedown blocked', async () => {
    const d = did()
    const [a, b, other] = [cid(), cid(), cid()]
    // The takedown and the blocks it wrote share one timestamp; a later, unrelated block does not.
    await pool.query(
      "INSERT INTO blocked_images (did, cid, reason, blocked_by, kind, blocked_at) VALUES ($1, $2, 'r', $5, 'takedown', $6), ($1, $3, 'r', $5, 'takedown', $6), ($1, $4, 'r', $5, 'takedown', '2026-02-02T10:00:00Z')",
      [d, a, b, other, ACTOR, TAKEDOWN_AT],
    )
    const appealId = await appealOn('takedown', d, null, TAKEDOWN_AT)
    expect((await decideAppeal(pool, purge, DECIDER, appealId, 'overturned', 'ok')).ok).toBe(true)
    const rows = await pool.query<{ cid: string; unblocked_at: Date | null }>('SELECT cid, unblocked_at FROM blocked_images WHERE did = $1', [d])
    expect(Object.fromEntries(rows.rows.map((r) => [r.cid, r.unblocked_at !== null]))).toEqual({ [a]: true, [b]: true, [other]: false })
  })

  it('rolls the decision back when the case cannot be closed in the same step', async () => {
    const d = did()
    const a = cid()
    await pool.query("INSERT INTO blocked_images (did, cid, reason, blocked_by, kind) VALUES ($1, $2, 'r', $3, 'takedown')", [d, a, ACTOR])
    const appealId = await appealOn('block_image', d, a)
    const failClose = async () => {
      throw new Error('case update failed')
    }
    await expect(decideAppeal(pool, purge, DECIDER, appealId, 'overturned', 'ok', {}, failClose)).rejects.toThrow('case update failed')
    expect((await pool.query('SELECT unblocked_at FROM blocked_images WHERE did = $1', [d])).rows[0].unblocked_at).toBeNull()
  })
})
