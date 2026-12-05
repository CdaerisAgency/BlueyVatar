import { expect, test } from '@playwright/test'
import { signIn } from './signed-in'

// Public pages are static and ask /api/viewer after load (#225). These tests cover both states of the
// header, footer, landing call to action and pricing buttons, plus the /login redirect and caching headers.

test.describe('signed out', () => {
  test('landing page shows Sign in in the header and footer and sends the call to action to /login', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    await expect(page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Set up your avatar' })).toHaveAttribute('href', '/login')
  })

  test('pricing buttons go to /login', async ({ page }) => {
    await page.goto('/pricing')
    await expect(page.getByRole('link', { name: 'Get a key' })).toHaveAttribute('href', '/login')
  })
})

test.describe('signed in', () => {
  test.beforeEach(async ({ context }) => {
    await signIn(context)
  })

  test('/login redirects to /account', async ({ page }) => {
    await page.goto('/login')
    await expect(page).toHaveURL(/\/account$/)
  })

  test('landing page swaps Sign in for the account menu and sends the call to action to /account', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: /account menu/i })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' })).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Sign in' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Set up your avatar' })).toHaveAttribute('href', '/account')
  })

  test('the free plan button goes to /account', async ({ page }) => {
    await page.goto('/pricing')
    await expect(page.getByRole('link', { name: 'Get a key' })).toHaveAttribute('href', '/account')
  })
})

test('session pages are private and the landing page is not', async ({ request }) => {
  const login = await request.get('/login', { maxRedirects: 0 })
  expect(login.headers()['cache-control']).toContain('private')
  const viewer = await request.get('/api/viewer')
  expect(viewer.headers()['cache-control']).toContain('private')
  const home = await request.get('/')
  expect(home.headers()['cache-control'] ?? '').not.toContain('private')
})
