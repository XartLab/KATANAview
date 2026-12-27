// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// #3289：最窄屏上当前工作区、交易锁、急停都要完整落在屏幕里。只查几何。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 320, height: 700 } })

test('320px 顶栏装得下工作区、交易锁和急停', async ({ page }) => {
  await openApp(page)
  for (const selector of ['.kc-tab-shell.active .kc-tab', '.kc-trade-lock', '.kc-estop-hold button']) {
    const box = (await page.locator(selector).boundingBox())!
    expect(box.width, selector).toBeGreaterThan(24)
    expect(box.x, selector).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, selector).toBeLessThanOrEqual(320)
  }
})

test('320px 有待确认操作时入口留着，急停仍在屏内', async ({ page }) => {
  await openApp(page)
  // 待确认按钮要 Agent 提交才出现：这里放一个同类名、同长短的占位，只查窄屏样式放不放它
  await page.locator('.kc-trade-lock').evaluate((lock) => {
    const queue = document.createElement('button')
    queue.className = 'kc-pending-queue'
    queue.textContent = '待确认 9'
    lock.before(queue)
  })
  await expect(page.locator('.kc-pending-queue')).toBeVisible()
  const box = (await page.locator('.kc-estop-hold button').boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(320)
})
