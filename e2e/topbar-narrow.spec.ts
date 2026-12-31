// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// #3289、#3310：任何宽度、中英文，当前工作区、交易锁、急停都完整落在屏幕里。只查几何。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 800, height: 700 } })

test('工作区选中线与下方窗格的焦点线之间留出间隔', async ({ page }) => {
  await page.setViewportSize({ width: 1181, height: 919 })
  await openApp(page)
  const gap = await page.locator('.kc-tab-shell.active').evaluate((tab) => {
    const line = getComputedStyle(tab, '::after')
    const bottom = tab.getBoundingClientRect().top + parseFloat(line.top) + parseFloat(line.height)
    return tab.closest('.kc-topbar')!.getBoundingClientRect().bottom - bottom
  })
  expect(gap).toBeGreaterThanOrEqual(2)
})

/** 出界或看不见的那些，连同宽度；空数组就是全过。 */
async function sweep(page: Page, extra: string[] = []) {
  const bad: string[] = []
  for (let width = 320; width <= 800; width += 5) {
    await page.setViewportSize({ width, height: 700 })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    for (const selector of ['.kc-tab-shell.active .kc-tab', '.kc-trade-lock', '.kc-estop-hold button', ...extra]) {
      const box = await page.locator(selector).boundingBox()
      if (!box || box.width <= 24 || box.x < 0 || box.x + box.width > width) bad.push(`${width} ${selector}`)
    }
    // boundingBox 不扣滚动区的裁切：当前标签要在滚动区里露出至少 64px（或整个标签）
    const clipped = await page.locator('.kc-tab-shell.active').evaluate((tab) => {
      const strip = tab.closest('.kc-workspace-strip')!.getBoundingClientRect()
      const own = tab.getBoundingClientRect()
      return Math.min(own.right, strip.right) - Math.max(own.left, strip.left) < Math.min(own.width, 64) - 1
    })
    if (clipped) bad.push(`${width} 当前标签被裁`)
  }
  return bad
}

/** 待确认按钮要 Agent 提交才出现：放一个同类名、同长短的占位。 */
const addPendingQueue = (page: Page) =>
  page.locator('.kc-trade-lock').evaluate((lock) => {
    const queue = document.createElement('button')
    queue.className = 'kc-pending-queue'
    queue.innerHTML = '<svg></svg>待确认 9'
    lock.before(queue)
  })

for (const locale of ['zh-CN', 'en-US']) {
  test.describe(locale, () => {
    test.use({ locale })

    test('320–800px 顶栏装得下工作区、交易锁和急停', async ({ page }) => {
      await openApp(page)
      expect(await sweep(page)).toEqual([])
      // 宽屏上收起的按钮要回来
      await page.setViewportSize({ width: 1600, height: 900 })
      await expect(page.locator('.kc-topbar > [data-fit-hidden]')).toHaveCount(0)
    })

    test('有待确认操作时入口也留着', async ({ page }) => {
      await openApp(page)
      await addPendingQueue(page)
      expect(await sweep(page, ['.kc-pending-queue'])).toEqual([])
    })
  })
}
