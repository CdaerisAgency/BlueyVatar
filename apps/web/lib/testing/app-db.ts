import { afterAll, beforeAll } from 'vitest'
import { testDbUrl, useSchema } from './pg-schema'

// Singletons the app caches on globalThis. Cleared so each describe block gets stores bound to its own schema.
const CACHED = ['__bvPool', '__bvClaimStore', '__bvPushStore', '__bvStore', '__bvRate']

/**
 * Points the app's database singletons at a fresh schema for the enclosing describe block, so its stores read and write
 * Postgres as in production. Call inside describe. Restores the environment after the block.
 */
export function useAppDb(name: string) {
  const pool = useSchema(name, { migrations: 'all' })
  const g = globalThis as Record<string, unknown>
  beforeAll(() => {
    process.env.DATABASE_URL = testDbUrl
    for (const k of CACHED) delete g[k]
    g.__bvPool = pool
  })
  afterAll(() => {
    delete process.env.DATABASE_URL
    for (const k of CACHED) delete g[k]
  })
  return pool
}
