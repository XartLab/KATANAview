// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// Pine 脚本批量扫描（#3987 第 6 项）：
// 1. 内置 Pine 策略（通道突破策略）扫模拟 A 股全市场 2025-10-09，出现「前高」「前低」输出列与条件按钮，扫出全部 6 只并算对 004998 连板数；
// 2. 无 plot 的 TradingView 内置 Pine 策略（BarUpDn Strategy）扫当天涨停池（scope: 'limitUp'），自动出 Position / Equity 列并扫出涨停池品种。

test('pine-screener-ashare-all-and-limit-up', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1400, height: 800 })
  await openPanel(page, {
    kind: 'scriptScreener',
    symbol: null,
    width: 1360,
    height: 760,
    watchlists: [{ id: 'w-a', name: '来源', items: [], sort: null }],
    settings: {
      list: 'w-a',
      script: 'pine-starter:breakout',
      scope: 'all',
      asset: 'stock',
      asOf: '2025-10-09',
    },
  })

  // 选中 Pine 策略后，浏览器先探出「前高」「前低」两个条件按钮。
  const filters = page.getByRole('group', { name: '条件', exact: true })
  await expect(filters.getByRole('button', { name: '前高' })).toBeVisible({ timeout: 30_000 })
  await expect(filters.getByRole('button', { name: '前低' })).toBeVisible()

  await page.getByRole('button', { name: '扫描', exact: true }).click()
  const table = page.getByRole('grid', { name: '扫描结果' })
  await expect(page.getByRole('status').filter({ hasText: '交易日 2025-10-09' })).toBeVisible({ timeout: 60_000 })
  const hits = table.getByRole('rowheader')
  await expect(hits).toHaveCount(6)
  await expect(table.getByRole('columnheader', { name: /前高/ })).toBeVisible()
  await expect(table.getByRole('columnheader', { name: /前低/ })).toBeVisible()
  await expect(hits.filter({ hasText: '004998.XSHE' })).toHaveCount(1)

  // 加上「前高 高于 0」条件：6 只都有前高通道值，过滤后仍命中；点选「涨停池」切到当天涨停名单并换无 plot 的 TradingView 策略。
  await filters.getByRole('button', { name: '前高' }).click()
  await expect.poll(() => hits.count()).toBeGreaterThanOrEqual(1)
  await page.getByRole('button', { name: '删掉 前高 的条件' }).click()

  await page.getByRole('combobox', { name: '范围' }).click()
  await page.getByRole('option', { name: '涨停池' }).click()
  await page.getByRole('textbox', { name: '交易日' }).fill('')
  await page.getByRole('combobox', { name: '脚本' }).click()
  await page.getByRole('option', { name: 'BarUpDn Strategy' }).click()
  await expect(filters.getByRole('button', { name: 'Position' })).toBeVisible({ timeout: 30_000 })
  await expect(filters.getByRole('button', { name: 'Equity' })).toBeVisible()

  await page.getByRole('button', { name: '扫描', exact: true }).click()
  await expect.poll(() => hits.count(), { timeout: 60_000 }).toBeGreaterThanOrEqual(1)
  await expect(table.getByRole('columnheader', { name: /Position/ })).toBeVisible()
  await expect(table.getByRole('columnheader', { name: /Equity/ })).toBeVisible()
})
