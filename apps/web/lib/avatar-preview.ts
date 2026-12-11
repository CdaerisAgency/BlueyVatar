import { avatarUrl } from './avatar-snippets'
import { publicDeliveryBase } from './delivery-base'

/** The avatar URL shown to the owner for their primary email hash. Delivery answers an unlinked or avatar-less hash with its default-avatar redirect, never a 404. */
export function ownerAvatarUrl(emailHash: string, env?: Record<string, string | undefined>): string {
  return avatarUrl(publicDeliveryBase(env), emailHash)
}
