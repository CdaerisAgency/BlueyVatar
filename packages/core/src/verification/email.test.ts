import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConsoleSender, ResendSender, emailSender } from './email.js'

afterEach(() => vi.restoreAllMocks())

describe('emailSender', () => {
  it('constructs in production without RESEND_API_KEY, and every send fails closed', async () => {
    const sender = emailSender({ NODE_ENV: 'production' })
    await expect(sender.send({ to: 'a@example.com', subject: 'Your code', text: 'code 482913' })).rejects.toThrow(/RESEND_API_KEY/)
  })

  it('uses the console sender in development and test when the key is missing', () => {
    expect(emailSender({ NODE_ENV: 'development' })).toBeInstanceOf(ConsoleSender)
    expect(emailSender({})).toBeInstanceOf(ConsoleSender)
    expect(emailSender({ NODE_ENV: 'test' })).toBeInstanceOf(ConsoleSender)
  })

  it('uses Resend when the key is set, in any environment', () => {
    expect(emailSender({ NODE_ENV: 'production', RESEND_API_KEY: 'k' })).toBeInstanceOf(ResendSender)
  })
})

describe('ConsoleSender', () => {
  it('does not write the message body to the log by default', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await new ConsoleSender().send({ to: 'a@example.com', subject: 'Your code', text: 'code 482913' })
    const printed = log.mock.calls.flat().join('\n')
    expect(printed).toContain('Your code')
    expect(printed).not.toContain('482913')
    expect(printed).not.toContain('a@example.com')
  })

  it('logs the body only when built for development', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const sender = emailSender({ NODE_ENV: 'development' })
    await sender.send({ to: 'a@example.com', subject: 'Your code', text: 'code 482913' })
    expect(log.mock.calls.flat().join('\n')).toContain('code 482913')
    expect(log.mock.calls.flat().join('\n')).not.toContain('a@example.com')
  })
})
