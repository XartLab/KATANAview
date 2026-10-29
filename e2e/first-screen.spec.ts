// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 首屏以账户为中心（#492，产品稿「首屏」）：全新浏览器打开，不连任何数据源，左边账户、运行中心、持仓与订单页签，右边图表。
// 断言的是用户看到的：可见、尺寸非零、左右位置，没有往存储里预先塞工作区。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

async function box(locator: Locator) {
  await expect(locator).toBeVisible()
  const rect = await locator.boundingBox()
  expect(rect).not.toBeNull()
  expect(rect!.width).toBeGreaterThan(100)
  expect(rect!.height).toBeGreaterThan(60)
  return rect!
}

test('首屏有账户、运行中心、持仓与订单页签、图表，左边账户右边图表', async ({ page }) => {
  await openApp(page)
  const main = page.getByRole('main')
  const accounts = main.getByRole('region', { name: /^账户/ })
  const runCenter = main.getByRole('region', { name: /^运行中心/ })
  const positions = main.getByRole('region', { name: /^仓位/ })
  const chart = main.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

  const [a, r, p, c] = [await box(accounts), await box(runCenter), await box(positions), await box(chart)]
  // 左列从上到下：账户、运行中心、持仓；图表在右边，左边约 38%、图表约 62%。
  expect(a.y).toBeLessThan(r.y)
  expect(r.y).toBeLessThan(p.y)
  expect(c.x).toBeGreaterThan(a.x + a.width - 2)
  expect(c.x).toBeGreaterThan(r.x + r.width - 2)
  expect(c.x).toBeGreaterThan(p.x + p.width - 2)
  expect(c.width).toBeGreaterThan(a.width * 1.4)

  // 持仓与订单是同一格的两个页签，持仓在前；自选是图表那一格的后一个页签。
  const bookTabs = positions.getByRole('tab')
  await expect(bookTabs).toHaveCount(2)
  await expect(bookTabs.nth(0)).toHaveText(/^仓位/)
  await expect(bookTabs.nth(1)).toHaveText(/^订单/)
  await expect(bookTabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  const chartTabs = main.getByRole('region', { name: /^图表/ }).getByRole('tab')
  await expect(chartTabs).toHaveCount(2)
  await expect(chartTabs.nth(1)).toHaveText(/^自选/)
  await expect(chartTabs.nth(0)).toHaveAttribute('aria-selected', 'true')

  // 六个面板都在联动组 A：图表工具条上的联动组按钮写着「联动组 A」；账户、持仓、运行中心也各有联动组 A 的按钮（运行中心不联动，不带该按钮）。
  for (const region of [accounts, positions, chart]) {
    await expect(region.getByRole('button', { name: '联动组 A' }).first()).toBeVisible()
  }

  // 点订单页签，订单面板出现；磁带、市场统计、盘口不在首屏。
  await bookTabs.nth(1).click()
  await box(main.getByRole('region', { name: /^订单/ }))
  await expect(main.getByRole('region', { name: /^(智能磁带|市场统计|市场深度)/ })).toHaveCount(0)
})

test('首屏没有账户：账户格给补录和导入两个入口，仓位格只写一行提示、没有按钮（#1076）', async ({ page }) => {
  await openApp(page)
  const main = page.getByRole('main')
  const accounts = main.getByRole('region', { name: /^账户/ })
  const positions = main.getByRole('region', { name: /^仓位/ })

  await expect(accounts.getByRole('heading', { name: '还没有账户', exact: true })).toBeVisible()
  // 工具条上另有「补录成交」图标按钮，所以只数空态那一块里的
  const accountsState = accounts.locator('.kc-panel-state')
  await expect(accountsState.getByRole('button')).toHaveCount(2)
  await expect(accountsState.getByRole('button', { name: '补录成交…' })).toBeVisible()
  await expect(accountsState.getByRole('button', { name: '导入 CSV…' })).toBeVisible()

  const hint = positions.getByRole('heading', { name: '还没有账户，先在账户面板补录成交或导入 CSV' })
  await expect(hint).toBeVisible()
  await expect(positions.locator('.kc-panel-state').getByRole('button')).toHaveCount(0)
})
