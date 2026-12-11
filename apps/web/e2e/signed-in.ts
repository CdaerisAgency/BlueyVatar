import type { BrowserContext } from '@playwright/test'
import { signSession } from '../lib/session-cookie'

// Must match SESSION_SECRET in playwright.config.ts, which the e2e web server runs with.
const SECRET = 'e2e-session-secret-not-for-production'

/** Signed by the app's own signSession, so the browser is read as signed in by the production parser. */
export function signedInCookie(did = 'did:plc:e2eaccount0000000000000', now = Date.now()): string {
  return signSession(did, SECRET, now)
}

/** Signs the context in as a seeded account. Use in beforeEach of any test that needs an account page. */
export async function signIn(context: BrowserContext): Promise<void> {
  await context.addCookies([{ name: 'bv_session', value: signedInCookie(), domain: 'localhost', path: '/', httpOnly: true }])
}
