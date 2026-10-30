// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { paneChange, paneScan, paneShot } from './pane-pixels'
import { openPanel } from './support'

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
  await expect(page.locator('.kc-market-section').first()).toHaveText('订单簿深度 · ±2.5%')
  // 三条小折线：TPS（绿）、盘口深度买卖（绿红）、成交流买卖（绿红），红、绿线都铺在图的宽度上。
  await page.evaluate(() => window.panelHarness.settle())
  const lines = { selector: '.kc-market-canvas' }
  await expect.poll(async () => (await paneScan(page, 'up', lines)).hits).toBeGreaterThan(2500)
  const down = await paneScan(page, 'down', lines)
  expect(down.hits).toBeGreaterThan(2500)
  expect(down.x1 - down.x0).toBeGreaterThan(400)
})

test('market-stats-hover', async ({ page }) => {
  // 指着小折线的中间：三段一起换成那 10 秒的读数，标题写上时刻。
  await openPanel(page, { kind: 'marketStats', height: 480, time: AT })
  await ready(page)
  const box = (await page.locator('.kc-market-plot').boundingBox())!
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.panelHarness.settle())
  const before = await paneShot(page, '.kc-market-canvas')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // 中间那一点是第 46 格，格末 03:12:40（03:05:00 起 10 秒一格）。
  await expect(page.locator('.kc-market-section').first()).toHaveText('订单簿深度 · 03:12:40')
  await expect
    .poll(async () => {
      const change = await paneChange(page, before, '.kc-market-canvas')
      // 指针那一列上有变化（竖线与点），三段小折线一起换成那一刻的样子，变化铺满整个图高。
      return (
        change.hits > 100 &&
        change.x0 <= box.width / 2 + 4 &&
        change.x1 >= box.width / 2 - 4 &&
        change.y1 - change.y0 > box.height * 0.6
      )
    })
    .toBe(true)
})

test('market-stats-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'marketStats', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
})
