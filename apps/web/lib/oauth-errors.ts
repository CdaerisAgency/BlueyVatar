import { OAuthResolverError } from '@atproto/oauth-client-node'

/**
 * Whether `authorize()` failed because the typed handle leads to no account: the handle does not resolve to a DID, or
 * the DID document does not list it back (atproto handles are valid only both ways, https://atproto.com/specs/handle).
 * `@atproto/oauth-resolver` wraps every identity error in an `OAuthResolverError` whose cause is the
 * `IdentityResolverError` from `@atproto-labs/identity-resolver`. That class is not exported, so it is matched by its
 * `name`. A DID lookup or server metadata failure is a different error and returns false.
 */
export function isUnknownHandle(err: unknown): boolean {
  return err instanceof OAuthResolverError && err.cause instanceof Error && err.cause.name === 'IdentityResolverError'
}
