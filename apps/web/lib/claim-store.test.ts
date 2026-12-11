import { describe, expect, it } from 'vitest'
import { pgClaimStore } from './claim-store'
import { decryptJson } from '@blueyvatar/core/verification'

// A pool stub that records the last query and returns the rows it is given.
function fakePool(rows: Record<string, unknown>[] = []) {
  const calls: { text: string; params: unknown[] }[] = []
  const pool = {
    query: async (text: string, params: unknown[] = []) => {
      calls.push({ text, params })
      return { rows }
    },
  }
  return { pool: pool as never, calls }
}

describe('claim store (postgres) Mastodon app secret', () => {
  const app = { instance: 'mastodon.social', clientId: 'id', clientSecret: 'plain-secret-value', redirectUri: 'https://blueyvatar.com/cb' }

  it('stores client_secret encrypted, not in the clear', async () => {
    const { pool, calls } = fakePool()
    await pgClaimStore(pool).putMastodonApp(app)
    const stored = calls[0]!.params[2] as string
    expect(stored).not.toContain(app.clientSecret)
    expect(stored.startsWith('v1:')).toBe(true)
    expect(decryptJson<string>(stored)).toBe(app.clientSecret)
  })

  it('reads back the secret it wrote', async () => {
    const write = fakePool()
    await pgClaimStore(write.pool).putMastodonApp(app)
    const row = { client_id: app.clientId, client_secret: write.calls[0]!.params[2], redirect_uri: app.redirectUri }
    const read = fakePool([row])
    expect(await pgClaimStore(read.pool).mastodonApp(app.instance)).toEqual(app)
  })

  it('still reads a legacy plaintext row', async () => {
    const legacy = { client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri }
    const { pool } = fakePool([legacy])
    expect(await pgClaimStore(pool).mastodonApp(app.instance)).toEqual(app)
  })
})
