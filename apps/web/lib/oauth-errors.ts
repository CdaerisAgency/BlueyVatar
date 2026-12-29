/**
 * Whether `authorize()` failed because the typed handle leads to no account: the handle does not resolve to a DID, or
 * the DID document does not list it back (atproto handles are valid only both ways, https://atproto.com/specs/handle).
 * `@atproto/oauth-resolver` wraps every identity error in an `OAuthResolverError` whose cause is the
 * `IdentityResolverError` from `@atproto-labs/identity-resolver`, which sets its `name` explicitly. Only that `name`
 * is checked: the production build copies the library into each server chunk, and the cached client (`oauthClient()`)
 * may come from another chunk, so `instanceof` against this module's copy of a class fails (issue #480 on staging).
 * A DID lookup or server metadata failure has a different cause and returns false.
 */
export function isUnknownHandle(err: unknown): boolean {
  return err instanceof Error && err.cause instanceof Error && err.cause.name === 'IdentityResolverError'
}
