import { describe, expect, it } from 'vitest'

const TITLES: Record<string, string> = {
  '../app/account/page': 'Overview',
  '../app/account/profile/page': 'Profile',
  '../app/account/avatars/page': 'Avatars',
  '../app/account/avatars/schedule/page': 'Avatar calendar',
  '../app/account/avatars/holidays/page': 'Holiday avatars',
  '../app/account/avatars/import/page': 'Import an avatar',
  '../app/account/effects/page': 'Effects',
  '../app/account/visibility/page': 'Visibility',
  '../app/account/claims/page': 'Linked accounts',
  '../app/account/domain/page': 'Custom profile domain',
  '../app/account/keys/page': 'API keys',
  '../app/account/billing/page': 'Plan and billing',
  '../app/account/notifications/page': 'Notifications',
  '../app/account/settings/page': 'Sign-out options',
  '../app/account/verify/page': 'Verify',
  '../app/account/appeal/page': 'Appeal',
}

describe('account page titles', () => {
  it.each(Object.entries(TITLES))('%s sets its title to the page heading', async (path, title) => {
    const mod = await import(/* @vite-ignore */ path)
    expect(mod.metadata).toEqual({ title })
  })
})
