// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { expect, openAndConnect, test } from './journeys/app'

// 自选点一行就换图（#1744）：新建一个工作区，左格加图表、右格加自选，不用碰联动组；点第二行图表换品种，上箭头换回第一行。
// 把自选改成「不联动」以后点行，图表照样换，底下也没有「没联动」说明行。
// 参照 TradingView：点自选里的一行，当前图表换成那个品种（出处：tradingview.com/chart，2026-11-11 实操）。
// 断言的是图表标题栏上用户看得到的品种按钮，不是动作有没有发出。

const symbolButton = (panel: Locator) => panel.getByRole('button', { name: /^品种：/ })

async function blankWorkspaceWithChartAndWatchlist(page: Page) {
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  const empty = page.locator('.kc-pane-empty')
  await expect(empty).toHaveCount(2)
  for (const [left, name, group] of [
    [2, '图表', null],
    [1, '自选', '面板'],
  ] as const) {
    await empty.first().getByRole('button', { name: '选择一个面板' }).click()
    if (group) await page.getByRole('menuitem', { name: group, exact: true }).hover()
    await page.getByRole('menuitem', { name, exact: true }).first().click()
    await expect(empty).toHaveCount(left - 1)
  }
}

test('J-watch-open 新开的自选不用联动，点一行图表就换', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await blankWorkspaceWithChartAndWatchlist(page)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const chartPanel = page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).last()
  const rows = watchlist.locator('.kc-wl-row')
  await expect(rows.nth(1)).toBeVisible()
  const first = (await rows.nth(0).getAttribute('data-ref'))!
  const second = (await rows.nth(1).getAttribute('data-ref'))!
  expect(first).not.toBe(second)

  await rows.nth(1).click()
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(`品种：${second}`)
  await rows.nth(0).click()
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(`品种：${first}`)
  await rows.nth(1).click()
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(`品种：${second}`)
  await page.keyboard.press('ArrowUp')
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(`品种：${first}`)
})

test('J-watch-open 自选改成不联动以后点行，图表照样换，没有「没联动」说明行', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const chartPanel = page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()
  const rows = watchlist.locator('.kc-wl-row')
  await expect(rows.nth(1)).toBeVisible()
  await watchlist
    .getByRole('button', { name: /^联动组 A/ })
    .first()
    .click()
  await page.getByRole('menuitemcheckbox', { name: '不联动' }).click()
  await expect(watchlist.getByRole('button', { name: /^联动组 A/ })).toHaveCount(0)
  const second = (await rows.nth(1).getAttribute('data-ref'))!
  await rows.nth(1).click()
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(`品种：${second}`)
  await expect(watchlist.getByText('没联动')).toHaveCount(0)
})

test('J-watch-open 自选里按 Space 把图换到下一个品种，到底绕回第一个', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await blankWorkspaceWithChartAndWatchlist(page)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const chartPanel = page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).last()
  const rows = watchlist.locator('.kc-wl-row')
  await expect(rows.nth(1)).toBeVisible()
  const count = await rows.count()
  const ref = async (index: number) => (await rows.nth(index).getAttribute('data-ref'))!
  await rows.nth(0).click()
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(new RegExp(`^品种：${await ref(0)}`))
  await page.keyboard.press('Space')
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(new RegExp(`^品种：${await ref(1)}`))
  await rows.nth(count - 1).click()
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(new RegExp(`^品种：${await ref(count - 1)}`))
  await page.keyboard.press('Space')
  await expect(symbolButton(chartPanel)).toHaveAccessibleName(new RegExp(`^品种：${await ref(0)}`))
})
