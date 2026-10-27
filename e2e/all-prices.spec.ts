// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { paneHits, paneScan } from './pane-pixels'
import { openPanel } from './support'

// 所有价格：固定时刻（2026-10-08 03:00 UTC）SIM1 今天三小时的成交按价位汇总。档位放粗到 200 美元一档，一屏放得下全表，
// 三种高亮（成交量与笔数的最大值、Bid/Ask 大亮小暗、Delta 正负的最大）都在画面里。

const statusLine = (page: import('@playwright/test').Page) => page.locator('.kc-canvas-table-status')

test('all-prices', async ({ page }) => {
  await openPanel(page, { kind: 'allPrices', settings: { grouping: 2000 }, height: 360 })
  await expect(statusLine(page)).toContainText('今天 · 10-08 00:00 – 现在（UTC） · ')
  await expect(statusLine(page)).toContainText(' 档')
  await page.evaluate(() => window.panelHarness.settle())
  // 三种高亮：成交量与笔数的最大值是橙字，Delta 最大是绿字、最小是红字（负数的字多是红的）。
  await expect.poll(() => paneHits(page, 'orange')).toBeGreaterThan(50)
  expect(await paneHits(page, 'up')).toBeGreaterThan(70)
  expect(await paneHits(page, 'down')).toBeGreaterThan(200)
})

test('all-prices-sorted', async ({ page }) => {
  await openPanel(page, {
    kind: 'allPrices',
    settings: { grouping: 2000, sort: 'delta', sortDescending: false },
    height: 360,
  })
  await expect(statusLine(page)).toContainText(' 档')
  await expect(page.getByRole('button', { name: 'Delta：从小到大，点一下反过来' })).toBeVisible()
  // Delta 从小到大：最小的（红）排在最上面，最大的（绿）在最下面。
  await page.evaluate(() => window.panelHarness.settle())
  await expect.poll(async () => (await paneScan(page, 'up')).cy - (await paneScan(page, 'down')).cy).toBeGreaterThan(40)
})

test('all-prices-no-trades', async ({ page }) => {
  // 模拟行情从 2024-01-01 开始，之前没有成交。
  await openPanel(page, {
    kind: 'allPrices',
    settings: { period: 'custom', customStart: '2023-06-01', customEnd: '2023-06-02' },
  })
  await expect(statusLine(page)).toContainText('没有成交')
})

test('all-prices-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'allPrices', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
})
