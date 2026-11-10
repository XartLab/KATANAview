// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自选补齐（一）：Σ 汇总行、行样式（表格 / 标准行）、图标开关。断言用户看到的字：汇总行的数是表里那一列算出来的，点一下换统计。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
const rows = (page: Page) => page.locator('.kc-wl-row')
const sum = (page: Page) => page.locator('.kc-wl-sum')

async function open(page: Page, settings: Record<string, string | boolean> = {}) {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists, height: 300, settings })
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).first().locator('.kc-wl-num').first()).not.toHaveText('—')
}

test('watchlist-summary-row', async ({ page }) => {
  // 汇总行默认关了（照 TradingView，只在 Advanced view 里有）：先在设置里打开。
  await open(page, { summary: true })
  const changes = (await rows(page).locator('.kc-wl-num:nth-child(4)').allTextContents()).map(parseFloat)
  await expect(sum(page).getByRole('button')).toHaveText('Σ Avg')
  const avg = changes.reduce((a, b) => a + b, 0) / changes.length
  expect(parseFloat((await sum(page).locator('.kc-wl-num:nth-child(4)').textContent()) ?? '')).toBeCloseTo(avg, 1)
  // 点一下：Avg → Median → Min，数跟着变成最小的那一个。
  await sum(page).getByRole('button').click()
  await expect(sum(page).getByRole('button')).toHaveText('Σ Median')
  await sum(page).getByRole('button').click()
  await expect(sum(page).getByRole('button')).toHaveText('Σ Min')
  expect(parseFloat((await sum(page).locator('.kc-wl-num:nth-child(4)').textContent()) ?? '')).toBeCloseTo(
    Math.min(...changes),
    1,
  )
  // 价格列不汇总。
  await expect(sum(page).locator('.kc-wl-num').first()).toHaveText('—')
})

test('watchlist-summary-off', async ({ page }) => {
  await open(page)
  await expect(sum(page)).toHaveCount(0)
  await open(page, { summary: true })
  await expect(sum(page)).toHaveCount(1)
})

test('watchlist-standard-layout', async ({ page }) => {
  await open(page, { layout: 'standard' })
  // 标准行没有列头，也只剩品种、最新价、涨跌、涨跌%四列。
  await expect(page.getByRole('columnheader')).toHaveCount(0)
  await expect(rows(page).first().locator('[role="gridcell"]')).toHaveCount(4)
})

test('watchlist-logo-off', async ({ page }) => {
  await open(page)
  await expect(rows(page).first().locator('.kc-wl-logo')).toBeVisible()
  await open(page, { logo: false })
  await expect(page.locator('.kc-wl-logo')).toHaveCount(0)
})
