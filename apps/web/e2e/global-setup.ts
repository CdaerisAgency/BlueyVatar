import { createServer, type Server } from 'node:http'
import pg from 'pg'
import { E2E_DID, E2E_SID } from './signed-in'

const STUB_PORT = Number(process.env.E2E_STUB_PORT ?? 3101)

/** The session row the signed-in cookie names (session cookies must carry the id of a live row). */
async function seedSession(): Promise<void> {
  const url = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL
  if (!url) throw new Error('E2E_DATABASE_URL or TEST_DATABASE_URL must point at a migrated database')
  const pool = new pg.Pool({ connectionString: url, max: 1 })
  try {
    await pool.query(
      `INSERT INTO web_session (id, did, device) VALUES ($1, $2, 'e2e') ON CONFLICT (id) DO UPDATE SET did = EXCLUDED.did, last_used_at = now()`,
      [E2E_SID, E2E_DID],
    )
  } finally {
    await pool.end()
  }
}

/** The seeded profile the delivery stub serves. */
export const SEEDED = {
  handle: 'alice.test',
  did: 'did:plc:e2ealice0000000000000000',
  displayName: 'Alice Example',
  description: 'Seeded for the browser tests.',
}

/** Stands in for the delivery API: /profile/{handle} for the seeded account, 404 for anything else. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  await seedSession()
  const server: Server = createServer((req, res) => {
    const m = /^\/profile\/([^/?]+)/.exec(req.url ?? '')
    if (m && decodeURIComponent(m[1]!).toLowerCase() === SEEDED.handle) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        did: SEEDED.did, handle: SEEDED.handle, displayName: SEEDED.displayName, description: SEEDED.description,
        avatar: {
          url: '/img/e2e/cid/sig/256.png',
          variants: [
            { size: 256, format: 'webp', url: '/img/e2e/cid/sig/256-q85.webp' },
            { size: 512, format: 'webp', url: '/img/e2e/cid/sig/512-q85.webp' },
            { size: 512, format: 'png', url: '/img/e2e/cid/sig/512.png' },
          ],
        }, jobTitle: 'Engineer', company: 'Example Co', location: 'Lisbon', pronouns: 'she/her',
        links: [], interests: ['birds'], verifiedAccounts: [],
      }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{"error":{"code":"not_found"}}')
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(STUB_PORT, '127.0.0.1', resolve)
  })
  return () => new Promise<void>((resolve) => void server.close(() => resolve()))
}
