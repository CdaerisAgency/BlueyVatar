/** Pure helpers for session-aware links, the session-cookie route list, and clickjacking headers, kept free of React so they are easy to test. */

/** Footer links for this visitor. The "Sign in" link is dropped when `hideSignIn` is true: signed in, or not known yet. */
export function footerLinksFor<L extends { href: string }>(links: readonly L[], hideSignIn: boolean): L[] {
  return links.filter((l) => !(hideSignIn && l.href === '/login'))
}

/** Where a pricing plan button goes for this visitor, or null when a paid plan starts checkout directly. */
export function pricingTarget(tier: string, signedIn: boolean): string | null {
  if (!signedIn) return '/login'
  return tier === 'free' ? '/account' : null
}

/** Where the landing page call to action goes for this visitor. */
export function heroTarget(signedIn: boolean): string {
  return signedIn ? '/account' : '/login'
}

/** Routes whose HTML depends on the session cookie. They are never stored in a shared cache. */
export const SESSION_ROUTES = ['/login', '/account/:path*', '/report', '/integrations', '/p/:handle*'] as const

/**
 * Every path except the embeddable profile card, in both URL forms: /p/{handle}/card and /p/{handle}.card.
 * next.config.ts headers() match the request path before rewrites, so the .card alias needs its own branch.
 * The dot is written [.] because path-to-regexp drops a backslash escape inside a group.
 * The card sends its own CSP with frame-ancestors * (lib/profile-card.ts); excluding it here keeps it to that one policy.
 */
export const FRAME_PROTECTED_SOURCE = '/((?!p/[^/]+/card/?$|p/[^/]+[.]card/?$).*)'

/** Clickjacking protection for every page except the card: only this site may frame them. */
export const FRAME_PROTECTION_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
] as const
