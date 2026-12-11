import { describe, expect, it } from 'vitest'
import * as gravatarAlternative from '../app/gravatar-alternative/page'
import * as migrateFromGravatar from '../app/migrate-from-gravatar/page'
import * as pricing from '../app/pricing/page'

// A page that reads live admin settings must render per request. With `revalidate` (ISR) Next sends
// `s-maxage=N, stale-while-revalidate=...`: browsers keep the page or its link prefetch and serve it stale, and
// Chromium's background revalidation of a prefetch never reports finished, so a Playwright `networkidle` wait on
// any page linking there hangs (the a11y scan timed out on the second /account load, which prefetches /pricing).
describe('pages that read live settings', () => {
  it.each([
    ['pricing', pricing],
    ['gravatar-alternative', gravatarAlternative],
    ['migrate-from-gravatar', migrateFromGravatar],
  ])('%s is force-dynamic, not ISR', (_name, page) => {
    expect(page.dynamic).toBe('force-dynamic')
    expect(Object.keys(page)).not.toContain('revalidate')
  })
})
