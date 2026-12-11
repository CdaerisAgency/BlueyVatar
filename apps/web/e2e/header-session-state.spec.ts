import { expect, test, type Page } from '@playwright/test'
import { signIn } from './signed-in'

// #424: a signed-in person must never see "Sign in" in the header, neither in the first HTML nor after a failed
// /api/viewer request. The header shows a blank placeholder until the state is known.

const mainSignIn = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' })

/** Records whether a Sign in link ever appeared in the header or footer, from the first byte of the page on. */
async function watchForSignIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __sawSignIn?: boolean }
    w.__sawSignIn = false
    const check = () => {
      for (const a of document.querySelectorAll('header a, footer a')) if (a.textContent?.trim() === 'Sign in') w.__sawSignIn = true
    }
    new MutationObserver(check).observe(document, { childList: true, subtree: true, characterData: true })
  })
}

test.describe('signed in, first HTML (no JavaScript)', () => {
  test.use({ javaScriptEnabled: false })
  test.beforeEach(async ({ context }) => {
    await signIn(context)
  })

  for (const path of ['/', '/account/orgs']) {
    test(`${path} has no Sign in link before the session is known`, async ({ page }) => {
      await page.goto(path)
      await expect(page.locator('header [data-viewer="unknown"]')).toHaveCount(1)
      await expect(mainSignIn(page)).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Sign in' })).toHaveCount(0)
    })
  }
})

test.describe('signed in, with JavaScript', () => {
  test.beforeEach(async ({ context }) => {
    await signIn(context)
  })

  test('/account/orgs goes straight to the account menu', async ({ page }) => {
    await watchForSignIn(page)
    await page.goto('/account/orgs')
    await expect(page.getByRole('button', { name: /account menu/i })).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __sawSignIn?: boolean }).__sawSignIn)).toBe(false)
  })

  test('a failed /api/viewer request is retried instead of showing Sign in', async ({ page }) => {
    let calls = 0
    await page.route('**/api/viewer', async (route) => {
      calls += 1
      if (calls === 1) await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' })
      else await route.continue()
    })
    await watchForSignIn(page)
    await page.goto('/account/orgs')
    await expect(page.getByRole('button', { name: /account menu/i })).toBeVisible()
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(await page.evaluate(() => (window as unknown as { __sawSignIn?: boolean }).__sawSignIn)).toBe(false)
  })
})

test('signed out, the header swaps the placeholder for Sign in', async ({ page }) => {
  await page.goto('/')
  await expect(mainSignIn(page)).toHaveAttribute('href', '/login')
  await expect(page.locator('header [data-viewer="signed-out"]')).toHaveCount(1)
})
