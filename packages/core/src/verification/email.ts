/** Email sending. Resend over HTTPS in production, console output in development. */
export interface EmailSender {
  send(msg: { to: string; subject: string; text: string }): Promise<void>
}

export const DEFAULT_FROM = 'BlueyVatar <support@blueyvatar.com>'

export class ResendSender implements EmailSender {
  constructor(
    private apiKey: string,
    private from: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async send(msg: { to: string; subject: string; text: string }): Promise<void> {
    const res = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [msg.to], subject: msg.subject, text: msg.text }),
    })
    // Never include the response body or the address in the error.
    if (!res.ok) throw new Error(`Resend request failed with status ${res.status}`)
  }
}

/** Dev and test: logs the subject, never the recipient. The body (login codes, links) is logged only when `logBody` is set. */
export class ConsoleSender implements EmailSender {
  constructor(private logBody = false) {}

  async send(msg: { to: string; subject: string; text: string }): Promise<void> {
    console.log(`[email:dev] ${msg.subject}`)
    if (this.logBody) console.log(msg.text)
  }
}

/** Production with no RESEND_API_KEY: construction succeeds so the process starts, and every send fails closed. */
export class UnconfiguredSender implements EmailSender {
  async send(): Promise<void> {
    throw new Error('RESEND_API_KEY is not set; email cannot be sent in production')
  }
}

export function emailSender(env: Record<string, string | undefined> = process.env): EmailSender {
  if (env.RESEND_API_KEY) return new ResendSender(env.RESEND_API_KEY, env.EMAIL_FROM || DEFAULT_FROM)
  if (env.NODE_ENV === 'production') return new UnconfiguredSender()
  return new ConsoleSender(env.NODE_ENV === 'development')
}
