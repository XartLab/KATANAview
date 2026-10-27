// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { paneChange, paneScan, paneShot } from './pane-pixels'
import { openPanel } from './support'

// 成交量统计：2026-10-08 03:20 UTC 这一刻 SIM1 最近 24 小时、30 分钟一格的主动买、主动卖成交额。挑一格走了大半的时刻：
// 最后一格是正在走的那一格，刚开头时量还很小，线在最右边会掉下去。

const AT = Date.UTC(2026, 9, 8, 3, 20)

test('volume-stats', async ({ page }) => {
  await openPanel(page, { kind: 'volumeStats', height: 360, time: AT })
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  await expect(page.locator('.kc-stats-label')).toContainText('24 小时成交额')
  // 主动买（绿）、主动卖（红）两条线画满图的宽度（图 480px 宽）。
  await page.evaluate(() => window.panelHarness.settle())
  await expect
    .poll(async () => (await paneScan(page, 'up', { selector: '.kc-stats-canvas' })).hits)
    .toBeGreaterThan(900)
  const down = await paneScan(page, 'down', { selector: '.kc-stats-canvas' })
  expect(down.hits).toBeGreaterThan(1200)
  expect(down.x1 - down.x0).toBeGreaterThan(400)
})

test('volume-stats-hover', async ({ page }) => {
  // 指着图的中间那一格：标题换成那一格的时刻，读数换成那一格的，图上一条竖线、两个点。
  await openPanel(page, { kind: 'volumeStats', height: 360, time: AT })
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  const day = await page.locator('.kc-stats-value').textContent()
  const box = (await page.locator('.kc-stats-plot').boundingBox())!
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.panelHarness.settle())
  const before = await paneShot(page, '.kc-stats-canvas')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('.kc-stats-label')).toContainText('10月7日')
  await expect(page.locator('.kc-stats-value')).not.toHaveText(day!)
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

test('volume-stats-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'volumeStats', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
})
