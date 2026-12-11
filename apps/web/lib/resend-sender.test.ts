import { describe, expect, it } from 'vitest'
import { ConsoleSender, DEFAULT_FROM, ResendSender, emailSender } from '@blueyvatar/core/verification'

describe('resend sender', () => {
  it('posts to Resend with the key and default from', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    await new ResendSender('re_key', DEFAULT_FROM, f).send({ to: 'a@b.co', subject: 's', text: 't' })
    expect(calls[0]?.url).toBe('https://api.resend.com/emails')
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer re_key')
    expect(JSON.parse(String(calls[0]?.init.body)).from).toBe('BlueyVatar <support@blueyvatar.com>')
  })
  it('throws without leaking the address on failure', async () => {
    const f = (async () => new Response('bad a@b.co', { status: 422 })) as unknown as typeof fetch
    await expect(new ResendSender('k', 'f', f).send({ to: 'a@b.co', subject: 's', text: 't' })).rejects.toThrow(/422$/)
  })
  it('falls back to console without a key', () => {
    expect(emailSender({})).toBeInstanceOf(ConsoleSender)
    expect(emailSender({ RESEND_API_KEY: 'x' })).toBeInstanceOf(ResendSender)
  })
})
