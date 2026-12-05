import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/** Builds a PNG in the browser: horizontal bands red, green, blue, top to bottom (each a third of the height). */
async function bandedPng(page: Page, w: number, h: number) {
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas')
      c.width = w!
      c.height = h!
      const ctx = c.getContext('2d')!
      ;['#ff0000', '#00ff00', '#0000ff'].forEach((col, i) => {
        ctx.fillStyle = col
        ctx.fillRect(0, (i * h!) / 3, w!, h! / 3 + 1)
      })
      return c.toDataURL('image/png').split(',')[1]!
    },
    [w, h],
  )
  return { name: `band-${w}x${h}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }
}

const fileInput = (page: Page) => page.getByLabel('Image file (PNG or JPEG)')
const submit = (page: Page) => page.getByRole('button', { name: 'Submit' }).click()

test.describe('header drag cropper (issue #289)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/e2e-harness/header-crop')
  })

  test('starts at the middle, the old default, and sends no crop fields', async ({ page }) => {
    await fileInput(page).setInputFiles(await bandedPng(page, 1800, 1200))
    const group = page.getByRole('group', { name: 'Crop header image' })
    await expect(group).toBeVisible()
    await expect(group.getByLabel('Zoom')).toBeVisible()
    await submit(page)
    await expect(page.getByTestId('result')).toHaveText('1800x1200 crop=none')
  })

  test('arrow keys move the frame, with a visible focus ring, and the status line follows', async ({ page }) => {
    await fileInput(page).setInputFiles(await bandedPng(page, 1800, 1200))
    const frame = page.getByTestId('header-crop-preview')
    await frame.focus()
    const outline = await frame.evaluate((el) => getComputedStyle(el).outlineStyle)
    expect(outline).not.toBe('none')
    // Full width 1800, so 600 rows of spare height. Step 90, Shift 360: three presses clamp at the bottom.
    for (let i = 0; i < 3; i++) await frame.press('Shift+ArrowDown')
    await expect(page.getByTestId('header-crop-status')).toContainText('50 percent from the top')
    await submit(page)
    await expect(page.getByTestId('result')).toHaveText('1800x1200 crop=0,5000,10000')
    await frame.press('Home')
    await submit(page)
    await expect(page.getByTestId('result')).toHaveText('1800x1200 crop=none')
  })

  test('zoom caps at 600 pixels wide and the frame then moves sideways too', async ({ page }) => {
    await fileInput(page).setInputFiles(await bandedPng(page, 1800, 1200))
    await page.getByLabel('Zoom').fill('3') // the largest allowed zoom (1800 / 600)
    await submit(page)
    // 600 by 200 centered: x 600, y 500.
    await expect(page.getByTestId('result')).toHaveText('1800x1200 crop=3333,4167,3333')
    await page.getByTestId('header-crop-preview').press('Shift+ArrowRight') // step 30, Shift 120
    await page.getByRole('button', { name: 'Move up' }).click() // step 30
    await submit(page)
    await expect(page.getByTestId('result')).toHaveText('1800x1200 crop=4000,3917,3333')
  })

  test('dragging the picture moves the frame the other way', async ({ page }) => {
    await fileInput(page).setInputFiles(await bandedPng(page, 1800, 1200))
    const box = (await page.getByTestId('header-crop-preview').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 400, { steps: 8 }) // drag down: frame moves up
    await page.mouse.up()
    await submit(page)
    await expect(page.getByTestId('result')).toHaveText('1800x1200 crop=0,0,10000')
  })

  test('an image under 600 by 200 shows an error and no cropper', async ({ page }) => {
    await fileInput(page).setInputFiles(await bandedPng(page, 500, 400))
    await expect(page.getByRole('alert').filter({ hasText: 'at least' })).toHaveText('Header images must be at least 600 by 200 pixels. Choose a larger image.')
    await expect(page.getByRole('group', { name: 'Crop header image' })).toHaveCount(0)
  })

  test('has no axe violations and 44 pixel controls at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await fileInput(page).setInputFiles(await bandedPng(page, 1800, 1200))
    const group = page.getByRole('group', { name: 'Crop header image' })
    await expect(group).toBeVisible()
    const results = await new AxeBuilder({ page }).include('main').analyze()
    expect(results.violations.map((v) => v.id)).toEqual([])
    for (const el of await group.locator('button, input[type="range"]').all()) {
      const b = (await el.boundingBox())!
      expect(b.height).toBeGreaterThanOrEqual(43.5)
    }
  })
})
