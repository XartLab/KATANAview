// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { paneChange, paneScan, paneShot } from './pane-pixels'
import { openPanel } from './support'

// 流动性统计：2026-10-08 03:20 UTC 这一刻 SIM1 最近 24 小时、30 分钟一格离中间价 2.5% 以内的买、卖挂单额
// （每格是格内每分钟一本的平均）。时间固定时模拟盘口不动，画面每次一样。

const AT = Date.UTC(2026, 9, 8, 3, 20)

async function ready(page: import('@playwright/test').Page) {
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator('.kc-stats-value')).not.toHaveText('—')
}

test('liquidity-stats', async ({ page }) => {
  await openPanel(page, { kind: 'liquidityStats', height: 360, time: AT })
  await ready(page)
  await expect(page.locator('.kc-stats-label')).toContainText('订单簿流动性')
  // 买盘（绿）、卖盘（红）两条线都画满了图的宽度（图 480px 宽，线从左画到右）。
  await page.evaluate(() => window.panelHarness.settle())
  await expect
    .poll(async () => (await paneScan(page, 'up', { selector: '.kc-stats-canvas' })).hits)
    .toBeGreaterThan(1500)
  const down = await paneScan(page, 'down', { selector: '.kc-stats-canvas' })
  expect(down.hits).toBeGreaterThan(2500)
  expect(down.x1 - down.x0).toBeGreaterThan(400)
})

test('liquidity-stats-hover', async ({ page }) => {
  // 指着图的中间那一格：标题换成那一格的时刻，读数换成那一格的平均。
  await openPanel(page, { kind: 'liquidityStats', height: 360, time: AT })
  await ready(page)
  const box = (await page.locator('.kc-stats-plot').boundingBox())!
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.panelHarness.settle())
  const before = await paneShot(page, '.kc-stats-canvas')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('.kc-stats-label')).toContainText('10月7日')
  // 指着的那一格：图上多出一条贯穿整个图高的竖线（和两个点），在指针所在的那一列上，不改别处。
  await expect
    .poll(async () => {
      const change = await paneChange(page, before, '.kc-stats-canvas')
      return (
        change.hits > 100 &&
        change.y1 - change.y0 > box.height * 0.6 &&
        change.x1 - change.x0 < 20 &&
        Math.abs((change.x0 + change.x1) / 2 - box.width / 2) < 12
      )
    })
    .toBe(true)
})

test('liquidity-stats-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'liquidityStats', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
})
