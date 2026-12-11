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

/** Dev and test only: logs the subject, never the body or the recipient, since both carry secrets such as login codes. */
export class ConsoleSender implements EmailSender {
  async send(msg: { to: string; subject: string; text: string }): Promise<void> {
    console.log(`[email:dev] ${msg.subject}`)
  }
}

/** Production with no RESEND_API_KEY is a deploy error: throw rather than drop mail silently. */
export function emailSender(env: Record<string, string | undefined> = process.env): EmailSender {
  if (env.RESEND_API_KEY) return new ResendSender(env.RESEND_API_KEY, env.EMAIL_FROM || DEFAULT_FROM)
  if (env.NODE_ENV === 'production') throw new Error('RESEND_API_KEY is not set')
  return new ConsoleSender()
}
