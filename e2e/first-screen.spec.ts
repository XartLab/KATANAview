// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 首屏以行情为主（#1452，用户 2026-10-30 定，推翻 #492 的账户首屏）：全新浏览器打开，不连任何数据源，左边图表，右上自选，右中品种详情（#1730），右下一格页签
// （市场深度、仓位、订单、账户，停在市场深度），运行中心不在首屏。没连交易账户时，账户和下单面板的空态给出下一步。
// 断言的是用户看到的：可见、尺寸非零、左右上下位置、点了以后打开的对话框，没有往存储里预先塞工作区。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

async function box(locator: Locator) {
  await expect(locator).toBeVisible()
  const rect = await locator.boundingBox()
  expect(rect).not.toBeNull()
  expect(rect!.width).toBeGreaterThan(100)
  expect(rect!.height).toBeGreaterThan(60)
  return rect!
}

test('首屏有图表、自选、品种详情、市场深度，账户在页签里；图表在左占大头，右列自上而下是自选、品种详情、市场深度', async ({
  page,
}) => {
  await openApp(page)
  const main = page.getByRole('main')
  const chart = main.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()
  const watchlist = main.getByRole('region', { name: /^自选/ })
  const details = main.getByRole('region', { name: /^品种详情/ })
  const depth = main.getByRole('region', { name: /^市场深度/ })

  const [c, w, s, d] = [await box(chart), await box(watchlist), await box(details), await box(depth)]
  // 图表在左边（约 62%），自选和市场深度在右边一列，自选在上、市场深度在下。
  expect(w.x).toBeGreaterThan(c.x + c.width - 2)
  expect(d.x).toBeGreaterThan(c.x + c.width - 2)
  expect(s.x).toBeGreaterThan(c.x + c.width - 2)
  // 右列自上而下：自选、品种详情、市场深度，三格上下相接、各占一截（不重叠）。
  expect(w.y).toBeLessThan(s.y)
  expect(s.y).toBeLessThan(d.y)
  expect(s.y).toBeGreaterThanOrEqual(w.y + w.height - 2)
  expect(d.y).toBeGreaterThanOrEqual(s.y + s.height - 2)
  expect(c.width).toBeGreaterThan(w.width * 1.4)
  expect(c.width / (c.width + w.width)).toBeGreaterThan(0.55)
  expect(c.width / (c.width + w.width)).toBeLessThan(0.7)

  // 右下一格的页签：市场深度、仓位、订单、账户，默认停在市场深度；运行中心不在首屏。
  const tabs = main.getByRole('tablist', { name: '格子内的面板' }).getByRole('tab')
  await expect(tabs).toHaveText([/^市场深度/, /^仓位/, /^订单/, /^账户/])
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  await expect(main.getByRole('region', { name: /^运行中心/ })).toHaveCount(0)

  // 都在联动组 A：工具条上的联动组按钮写着「联动组 A」。
  for (const region of [chart, watchlist, details, depth])
    await expect(region.getByRole('button', { name: '联动组 A' }).first()).toBeVisible()

  // 点账户页签，账户面板出来；市场深度退到后面。
  await tabs.nth(3).click()
  await box(main.getByRole('region', { name: /^账户/ }))
  await expect(depth).toBeHidden()
})

test('没连交易账户：账户空态主按钮「连接交易账户」打开连接窗的连接列表，次按钮「用回放练习」，补录成交降成小链接', async ({
  page,
}) => {
  await openApp(page)
  const main = page.getByRole('main')
  await main.getByRole('tab', { name: /^账户/ }).click()
  const accounts = main.getByRole('region', { name: /^账户/ })

  await expect(accounts.getByRole('heading', { name: '还没有连接交易账户', exact: true })).toBeVisible()
  // 工具条上另有「补录成交」图标按钮，所以只看空态那一块里的
  const state = accounts.locator('.kc-panel-state')
  await expect(state.getByRole('button')).toHaveCount(4)
  await expect(state.getByRole('button', { name: '用回放练习' })).toBeVisible()
  await expect(state.locator('.kc-panel-state-links').getByRole('button', { name: '补录成交…' })).toBeVisible()
  await expect(state.locator('.kc-panel-state-links').getByRole('button', { name: '导入 CSV…' })).toBeVisible()
  // 补录成交、导入 CSV 是小链接，不是主按钮：主按钮只有「连接交易账户」一个
  await expect(state.locator('.k-btn.pri')).toHaveText('连接交易账户')

  await state.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog', { name: '连接' })
  await expect(dialog).toBeVisible()
  // 连接窗的「交易账户」一页在 #1458 并进了连接列表（一行一个连接，行情与账户同列），入口开在「连接」这一页
  const nav = dialog.getByRole('navigation', { name: '连接分类' })
  await expect(nav.getByRole('button', { name: '连接', exact: true })).toHaveAttribute('aria-current', 'true')
  await expect(dialog.getByRole('region', { name: '连接', exact: true })).toBeVisible()
  // 打开就是提供方卡片页（#1671），不是列表里的一张表单
  await expect(dialog.getByRole('group', { name: '选一个提供方' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'OKX 模拟盘', exact: true })).toBeVisible()
})

test('下单面板没在回放：空态给「连接交易账户」和「开始回放」两个按钮，连接按钮打开添加的提供方卡片页', async ({
  page,
}) => {
  await openApp(page)
  const main = page.getByRole('main')
  // 下单面板从目录里加（首屏不带）：新建 › 新面板 › 终端 › 下单面板，开在聚焦的格子里。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name: /^终端/ }).hover()
  await page.getByRole('menuitem', { name: '下单面板', exact: true }).click()
  const ticket = main.getByRole('region', { name: /^下单面板/ })
  await expect(ticket.getByRole('heading', { name: '没有在回放' })).toBeVisible()
  const state = ticket.locator('.kc-panel-state')
  await expect(state.getByRole('button', { name: '连接交易账户' })).toBeVisible()
  await expect(state.getByRole('button', { name: '开始回放' })).toBeVisible()

  await state.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog', { name: '连接' })
  const nav = dialog.getByRole('navigation', { name: '连接分类' })
  await expect(nav.getByRole('button', { name: '连接', exact: true })).toHaveAttribute('aria-current', 'true')
  await expect(dialog.getByRole('group', { name: '选一个提供方' })).toBeVisible()
})
