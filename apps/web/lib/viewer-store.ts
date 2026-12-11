/**
 * Who is signed in, as the browser knows it. One shared store for the header, footer, landing call to action and
 * pricing buttons, so they make one /api/viewer request per page load and always agree. Free of React so it is easy
 * to test; components read it through useViewer().
 *
 * The state starts as null (unknown). The server snapshot is always null: public pages are static HTML shared by every
 * visitor, so nothing session-specific may be rendered on the server. Until /api/viewer answers, the header shows a
 * neutral placeholder instead of "Sign in" (issue #424).
 *
 * A failed request (network error, a non-OK status such as the 503 the route sends when the session lookup fails, or a
 * body that is not a viewer) is retried. When every retry fails, an unknown state falls back to signed out, so a
 * visitor still gets a way to sign in, and a known state stays as it is (a failed refresh never signs the header out).
 */

export type ClientViewer = { signedIn: false } | { signedIn: true; name: string; initial: string; avatarSrc?: string | null }

/** Wait before each attempt, in ms. The first attempt runs at once. */
export const RETRY_DELAYS_MS = [0, 500, 1500, 3000] as const

const SIGNED_OUT: ClientViewer = { signedIn: false }

let current: ClientViewer | null = null
let generation = 0
let started = false
let listening = false
const subscribers = new Set<() => void>()

function set(v: ClientViewer): void {
  current = v
  for (const fn of subscribers) fn()
}

/** The parsed body when it is a viewer payload, else null. */
export function parseViewer(body: unknown): ClientViewer | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (b.signedIn === false) return SIGNED_OUT
  if (b.signedIn === true && typeof b.name === 'string' && typeof b.initial === 'string') {
    const avatarSrc = typeof b.avatarSrc === 'string' ? b.avatarSrc : null
    return { signedIn: true, name: b.name, initial: b.initial, avatarSrc }
  }
  return null
}

async function attempt(): Promise<ClientViewer | null> {
  try {
    const r = await fetch('/api/viewer', { cache: 'no-store', credentials: 'same-origin' })
    if (!r.ok) return null
    return parseViewer(await r.json())
  } catch {
    // Network failure or a non-200 reply: the caller retries.
    return null
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Asks /api/viewer, retrying on failure, and publishes the answer. A newer call wins over an older one still running.
 * The current state stays as it is while the request runs, so a refresh does not flash the placeholder.
 */
export async function refreshViewer(): Promise<void> {
  const mine = ++generation
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await sleep(delay)
    if (mine !== generation) return
    const v = await attempt()
    if (mine !== generation) return
    if (v) return set(v)
  }
  if (current === null) set(SIGNED_OUT)
}

/** A page restored from the Back/forward cache keeps its old state, so ask again (for example, after signing out). */
function onPageShow(e: PageTransitionEvent): void {
  if (e.persisted) void refreshViewer()
}

/** For useSyncExternalStore. The first subscriber starts the request. */
export function subscribeViewer(fn: () => void): () => void {
  subscribers.add(fn)
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener('pageshow', onPageShow)
    listening = true
  }
  if (!started) {
    started = true
    void refreshViewer()
  }
  return () => {
    subscribers.delete(fn)
  }
}

/** The current state: null while unknown. */
export function getViewer(): ClientViewer | null {
  return current
}

/** On the server the state is always unknown: see the comment at the top. */
export function getServerViewer(): ClientViewer | null {
  return null
}
