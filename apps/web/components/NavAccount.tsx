'use client'

import { COPY } from '../lib/copy'
import { ButtonLink } from './Button'
import ProfileMenu from './ProfileMenu'
import { useViewer } from './useViewer'

/**
 * Sign-in button for visitors, profile menu once /api/viewer says someone is signed in. While that is unknown (on the
 * server and until the answer comes) it shows a blank placeholder, so a signed-in person never sees "Sign in" (#424).
 * The wrapper keeps the width of the Sign in pill and the 44 px height in every state, so nothing moves when it swaps.
 */
export default function NavAccount() {
  const v = useViewer()
  return (
    <div className="flex min-h-11 min-w-26 items-center justify-end" data-viewer={v === null ? 'unknown' : v.signedIn ? 'signed-in' : 'signed-out'}>
      {v === null ? (
        <span aria-hidden="true" className="block h-11 w-26 rounded-bv-pill border-[1.5px] border-bv-line" />
      ) : v.signedIn ? (
        <ProfileMenu name={v.name} initial={v.initial} avatarSrc={v.avatarSrc} />
      ) : (
        <ButtonLink href="/login" variant="primary">
          {COPY.nav.signIn}
        </ButtonLink>
      )}
    </div>
  )
}
