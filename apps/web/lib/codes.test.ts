import { describe, expect, it } from 'vitest'
import { emailHash, emailMd5 } from '@blueyvatar/core'
import { CODE_TTL_MS, MAX_ATTEMPTS, checkCode, generateCode, hashCode, newPending } from './codes'

const DID = 'did:plc:abc123'
const HASH = 'a'.repeat(64)
const pending = (masked: string, code: string, now: number) => newPending(DID, HASH, masked, code, now, 'b'.repeat(32), 'v1:test', 'example.com')

describe('codes', () => {
  it('generates 6 digits', () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^\d{6}$/)
  })
  it('stores only a sha256 of the code', () => {
    const p = pending('j***@e***.com', '123456', 0)
    expect(p.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(p)).not.toContain('123456')
    expect(p.codeHash).toBe(hashCode(DID, HASH, '123456'))
  })
  it('carries the MD5 of the same normalized email', () => {
    const email = ' Alice@Example.com '
    const p = newPending(DID, emailHash(email), 'a***@e***.com', '123456', 0, emailMd5(email), 'v1:test', 'example.com')
    expect(p.emailMd5).toBe(emailMd5('alice@example.com'))
    expect(p.emailMd5).toMatch(/^[0-9a-f]{32}$/)
  })
  it('accepts the right code and trims input', () => {
    const p = pending('m', '000042', 1000)
    expect(checkCode(p, ' 000042 ', 2000)).toEqual({ ok: true })
  })
  it('counts wrong attempts and locks after the max', () => {
    let p = pending('m', '111111', 0)
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      const r = checkCode(p, '222222', 10)
      expect(r).toEqual({ ok: false, reason: 'wrong', attempts: i })
      p = { ...p, attempts: i }
    }
    expect(checkCode(p, '111111', 10)).toMatchObject({ ok: false, reason: 'locked' })
  })
  it('expires after 15 minutes', () => {
    const p = pending('m', '111111', 0)
    expect(checkCode(p, '111111', CODE_TTL_MS - 1)).toEqual({ ok: true })
    expect(checkCode(p, '111111', CODE_TTL_MS)).toMatchObject({ reason: 'expired' })
  })
  it('binds the code to the DID', () => {
    const p = pending('m', '111111', 0)
    expect(checkCode({ ...p, did: 'did:plc:other' }, '111111', 1)).toMatchObject({ ok: false })
  })
})
