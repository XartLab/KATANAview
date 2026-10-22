// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { expectPanel, openPanel } from './support'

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
  await expect(page.locator('.kc-stats-label')).toContainText('盘口流动性')
  await expectPanel(page, 'liquidity-stats.png')
})

test('liquidity-stats-hover', async ({ page }) => {
  // 指着图的中间那一格：标题换成那一格的时刻，读数换成那一格的平均。
  await openPanel(page, { kind: 'liquidityStats', height: 360, time: AT })
  await ready(page)
  const box = (await page.locator('.kc-stats-plot').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('.kc-stats-label')).toContainText('10月7日')
  await expectPanel(page, 'liquidity-stats-hover.png')
})

test('liquidity-stats-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'liquidityStats', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
  await expectPanel(page, 'liquidity-stats-disconnected.png')
})
