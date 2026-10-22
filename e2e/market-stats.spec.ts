// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { expectPanel, openPanel } from './support'

// 市场统计：2026-10-08 03:20 UTC 这一刻 SIM1 的最新价与 TPS、离中间价 ±2.5% 的盘口深度、24 小时成交流，
// 加最近 15 分钟每 10 秒一个点的三条小折线。时间固定时模拟行情不动，画面每次一样。

const AT = Date.UTC(2026, 9, 8, 3, 20)

async function ready(page: Page) {
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator('.kc-market-price')).not.toHaveText('—')
}

test('market-stats', async ({ page }) => {
  await openPanel(page, { kind: 'marketStats', height: 480, time: AT })
  await ready(page)
  await expect(page.locator('.kc-market-section').first()).toHaveText('盘口深度 · ±2.5%')
  await expectPanel(page, 'market-stats.png')
})

test('market-stats-hover', async ({ page }) => {
  // 指着小折线的中间：三段一起换成那 10 秒的读数，标题写上时刻。
  await openPanel(page, { kind: 'marketStats', height: 480, time: AT })
  await ready(page)
  const box = (await page.locator('.kc-market-plot').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // 中间那一点是第 46 格，格末 03:12:40（03:05:00 起 10 秒一格）。
  await expect(page.locator('.kc-market-section').first()).toHaveText('盘口深度 · 03:12:40')
  await expectPanel(page, 'market-stats-hover.png')
})

test('market-stats-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'marketStats', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
  await expectPanel(page, 'market-stats-disconnected.png')
})
