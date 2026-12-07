import { expect, test } from '@playwright/test'

// UI theme: Professional is data-ui-theme on <html>, set by index.html before React renders; KRAL is no attribute.
// The landing hero and its header stay KRAL in both themes.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('silhoufit-cookie-consent', 'accepted'))
})

test('the attribute is there before React renders and survives a reload', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('silhoufit-ui-theme', JSON.stringify({ customer: 'professional' }))
    }
  })
  // An empty app entry: nothing renders, so only the inline script in index.html can have set the attribute.
  await page.route('**/src/main.tsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ui-theme', 'professional')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ui-theme', 'professional')
})

test('KRAL has no attribute', async ({ page }) => {
  await page.route('**/src/main.tsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.goto('/')
  await expect(page.locator('html')).not.toHaveAttribute('data-ui-theme')
})

test('the hero and its header look the same in both themes', async ({ page }) => {
  const read = () =>
    page.evaluate(() => {
      const style = (selector: string) => {
        const node = document.querySelector(selector)
        if (!node) return null
        const css = getComputedStyle(node)
        return [css.fontFamily, css.borderRadius, css.color, css.backgroundColor, css.letterSpacing].join('|')
      }
      return ['.sv2-hero', '.sv2-hero-sub', '.sv2-hero-trust', '.sv2-header', '.sv2-btn', '.sv2-links a'].map(style)
    })

  await page.goto('/')
  await page.locator('.sv2-hero').waitFor()
  const kral = await read()
  await page.evaluate(() => (document.documentElement.dataset.uiTheme = 'professional'))
  expect(await read()).toEqual(kral)
  expect(kral.filter(Boolean).length).toBeGreaterThan(2)
})
