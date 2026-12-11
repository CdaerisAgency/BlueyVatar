import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConsoleSender, ResendSender, emailSender } from './email.js'

afterEach(() => vi.restoreAllMocks())

describe('emailSender', () => {
  it('throws in production when RESEND_API_KEY is missing, instead of falling back to console', () => {
    expect(() => emailSender({ NODE_ENV: 'production' })).toThrow(/RESEND_API_KEY/)
  })

  it('uses the console sender outside production when the key is missing', () => {
    expect(emailSender({ NODE_ENV: 'development' })).toBeInstanceOf(ConsoleSender)
    expect(emailSender({})).toBeInstanceOf(ConsoleSender)
  })

  it('uses Resend when the key is set, in any environment', () => {
    expect(emailSender({ NODE_ENV: 'production', RESEND_API_KEY: 'k' })).toBeInstanceOf(ResendSender)
  })
})

describe('ConsoleSender', () => {
  it('does not write the message body to the log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await new ConsoleSender().send({ to: 'a@example.com', subject: 'Your code', text: 'code 482913' })
    const printed = log.mock.calls.flat().join('\n')
    expect(printed).toContain('Your code')
    expect(printed).not.toContain('482913')
    expect(printed).not.toContain('a@example.com')
  })
})
