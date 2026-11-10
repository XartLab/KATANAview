// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './support'

// 板块与风险徽标（#457）：模拟科创板 689990.XSHG 的名字后面带「科」，主板 605990.XSHG 什么都没有。
// 断言用户看到的：徽标可见、有尺寸、悬停写全称与幅度、读屏名字是全称；图例、品种块、搜索结果、自选表四处都有。

const STAR = '689990.XSHG'
const MAIN = '605990.XSHG'
const FULL = '科创板：涨跌幅 20%'

test.use({ viewport: { width: 1000, height: 640 } })

async function expectBadge(badge: Locator) {
  await expect(badge).toBeVisible()
  await expect(badge).toHaveText('科')
  await expect(badge).toHaveAttribute('title', FULL)
  await expect(badge).toHaveAccessibleName(FULL)
  const box = await badge.boundingBox()
  expect(box!.width).toBeGreaterThan(4)
  expect(box!.height).toBeGreaterThan(4)
}

const ready = (page: Page) =>
  page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })

test('board-badges-chart-legend-and-symbol-block', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: STAR, toolbar: true, width: 900, height: 440 })
  await ready(page)
  await expectBadge(page.locator('.kc-legend-row .k-badge'))
  await expectBadge(page.locator('.kc-symbol-block .k-badge'))
  await expect(page.locator('.kc-symbol-block')).toHaveAccessibleName(`品种：${STAR}（${FULL}）`)
})

test('board-badges-main-board-has-none', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: MAIN, toolbar: true, width: 900, height: 440 })
  await ready(page)
  await expect(page.locator('.kc-legend-row b').first()).toBeVisible()
  await expect(page.locator('.k-badge')).toHaveCount(0)
})

test('board-badges-symbol-search', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: 'SIM1-PERP.SIM', search: true })
  await page.locator('#pane .kc-panel-state').getByRole('button', { name: '选择品种' }).click()
  await page.getByLabel('搜索品种').fill('689990')
  const rows = page.locator('.kc-ss-asset')
  await expect(rows).toHaveCount(1)
  await expectBadge(rows.locator('.k-badge'))
  // 收藏按钮的名字没被徽标带歪。
  await expect(rows.getByRole('button', { name: '收藏：689990' })).toBeVisible()
})

test('board-badges-watchlist', async ({ page }) => {
  const items = [STAR, MAIN].map((ref) => ({ type: 'symbol', ref }))
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: [{ id: 'w-a', name: 'A 股', items, sort: null }],
    height: 220,
  })
  const rows = page.locator('.kc-wl-row')
  await expect(rows).toHaveCount(2)
  await expectBadge(rows.filter({ hasText: '689990' }).locator('.k-badge'))
  await expect(rows.filter({ hasText: '605990' }).locator('.k-badge')).toHaveCount(0)
})
