// SPDX-License-Identifier: AGPL-3.0-only
import { chart, expect, test } from './app'

// J01 第一次打开到看见行情（docs/product/journeys.md）：参考 OpenMarket、TradingView 一打开就有数据，ATAS 的连接窗口。
// 全新浏览器打开，首屏就摆着连接入口，一键连上模拟行情，默认工作区的每块面板都有数，再从菜单进训练场。
// 断言的都是用户看到的：首屏的按钮、面板标题里的品种、表里的行、面板里没有空态、训练页上的标识。

test('J01 第一次打开到看见行情', async ({ page, lane }) => {
  void lane
  test.setTimeout(90_000)
  const main = page.getByRole('main')

  await test.step('1. 用全新的浏览器打开，首屏就看得到「连接」入口，不用进菜单找。', async () => {
    await page.goto('/')
    // 不开任何菜单：入口就在图表格子中间。
    await expect(chart(page).getByRole('button', { name: '连接模拟行情' })).toBeVisible()
    await expect(chart(page).getByRole('button', { name: '全部连接…' })).toBeVisible()
  })

  await test.step('2. 一键连上模拟行情。', async () => {
    await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
    // 图表自己打开了数据源的第一个品种，画出了 K 线（读屏摘要里有最新一根和现价）。
    await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT\.P/ })).toBeVisible({ timeout: 20_000 })
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/)
  })

  await test.step('3. 默认工作区里每块面板都有数据，没有空格子。', async () => {
    // 自选有内置列表，盘口跟着图表的品种，下方格子的磁带与市场统计都有数。
    await expect(main.getByRole('region', { name: /^自选/ }).getByRole('row')).not.toHaveCount(0)
    expect(
      await main
        .getByRole('region', { name: /^自选/ })
        .getByRole('row')
        .count(),
    ).toBeGreaterThan(5)
    const depth = main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })
    await expect(depth.getByRole('group', { name: 'SIM1USDT.P 市场深度', exact: true })).toContainText(/买一 \d/, {
      timeout: 20_000,
    })
    const bottom = main.getByRole('region', { name: /^智能磁带 SIM1USDT\.P/ })
    await expect(bottom.getByRole('group', { name: /逐笔成交/ })).toContainText(/最近 \d+ 笔/, { timeout: 20_000 })
    await expect(bottom.getByRole('tab', { name: /^市场统计/ })).toBeVisible()
    // 每块看得见的面板里都没有空态（未连接、未选品种、还没有账户、等数据……）。
    await expect(main.locator('.kc-panel-state')).toHaveCount(0, { timeout: 20_000 })
    await bottom.getByRole('tab', { name: /^市场统计/ }).click()
    await expect(main.getByRole('region', { name: /^市场统计/ })).toBeVisible()
    await expect(main.locator('.kc-panel-state')).toHaveCount(0, { timeout: 20_000 })
  })

  await test.step('4. 能主动进训练场，页面标着「合成行情」。', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '学习' }).click()
    await page.getByRole('menuitem', { name: /^训练场/ }).click()
    await expect(page).toHaveURL(/\/training\//)
    await expect(page.getByRole('note')).toContainText('合成行情')
  })
})

test.fixme('J01 第 5 步起：测试车道还没有只给 K 线的数据源 #970', async () => {
  // 5. 数据源只有 K 线时，图表照常能用，盘口和热力图写明缺什么数据。
})
