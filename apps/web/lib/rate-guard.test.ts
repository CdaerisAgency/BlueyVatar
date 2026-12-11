import { describe, expect, it, vi } from 'vitest'
import { failed, limited, lockedOut, LOCKOUT_CHECK_FAILED } from './rate-guard'

// A store whose every call fails, as when the database is unreachable.
const broken = vi.hoisted(() => {
  const down = async () => {
    throw new Error('db down')
  }
  return { hit: vi.fn(down), peek: vi.fn(down) }
})

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('./obs', () => ({ reportError: vi.fn(), log: { warn: vi.fn() } }))
vi.mock('./pool', () => ({ singleton: () => broken }))

describe('rate guard when the store is down', () => {
  it('refuses a lockout check instead of letting the attempt through', async () => {
    expect(await lockedOut('loginFail.ip')).toBe(LOCKOUT_CHECK_FAILED)
    expect(broken.peek).toHaveBeenCalled()
  })

  it('still lets an ordinary limit through', async () => {
    expect(await limited(['login.ip'])).toBeNull()
    expect(broken.hit).toHaveBeenCalled()
  })

  it('does not throw when recording a failure', async () => {
    await expect(failed('codeFail.did', 'did:plc:alice')).resolves.toBeUndefined()
  })
})
