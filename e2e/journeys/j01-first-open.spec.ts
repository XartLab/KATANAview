// SPDX-License-Identifier: AGPL-3.0-only
import { chart, expect, test, showChart } from './app'
import { openApp } from '../enter-app'

// J01 第一次打开到看见行情（docs/product/journeys.md）：参考 OpenMarket、TradingView 一打开就有数据，ATAS 的连接窗口。
// 全新浏览器打开，首屏就摆着连接入口，一键连上模拟行情，默认工作区（账户首屏，#492）里自选有内置列表，再从菜单进训练场。
// 断言的都是用户看到的：首屏的按钮、面板标题里的品种、表里的行、面板里没有空态、训练页上的标识。

test('J01 第一次打开到看见行情', async ({ page, lane }) => {
  void lane
  test.setTimeout(90_000)
  const main = page.getByRole('main')

  await test.step('1. 用全新的浏览器打开，首屏就看得到「连接」入口，不用进菜单找。', async () => {
    await openApp(page)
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

  await test.step('3. 默认工作区以账户为中心：账户、运行中心、持仓在左，自选是图表后面的页签，连上以后有内置列表。', async () => {
    for (const name of [/^账户/, /^运行中心/, /^仓位/]) await expect(main.getByRole('region', { name })).toBeVisible()
    // 自选是图表同一格的后一个页签：点开，内置列表有行。
    await main.getByRole('tab', { name: /^自选/ }).click()
    const watchlist = main.getByRole('region', { name: /^自选/ })
    await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible()
    expect(await watchlist.getByRole('row').count()).toBeGreaterThan(5)
    await showChart(page)
    await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT\.P/ })).toBeVisible()
    // 磁带、市场统计、盘口不在首屏。
    await expect(main.getByRole('region', { name: /^(智能磁带|市场统计|市场深度)/ })).toHaveCount(0)
  })

  await test.step('4. 能主动进训练场，页面标着「合成行情」。', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '学习' }).click()
    await page.getByRole('menuitem', { name: /^训练场/ }).click()
    await expect(page).toHaveURL(/\/training\//)
    await expect(page.getByRole('note')).toContainText('合成行情')
  })
})

test.describe('数据源只有 K 线', () => {
  // 车道的模拟行情只给 K 线：服务的能力声明如实写缺逐笔、盘口、盘口历史（packages/service/src/dev/lanes.ts），前端没有任何假数据。
  test.use({ barsOnly: true })

  test('J01 第 5 步 数据源只有 K 线时，图表照常能用，盘口和热力图写明缺什么数据', async ({ page, lane }) => {
    void lane
    test.setTimeout(90_000)
    const main = page.getByRole('main')

    await test.step('连上这个数据源，图表画出 K 线。', async () => {
      await openApp(page)
      await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
      await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT\.P/ })).toBeVisible({ timeout: 20_000 })
      await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/)
      // 画布上有背景以外的像素：以画布角上的颜色当背景，数不一样的像素。
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const canvas = document.querySelector<HTMLCanvasElement>('.kc-live-chart canvas')
              if (!canvas || canvas.width === 0) return 0
              const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
              let ink = 0
              for (let at = 4; at < data.length; at += 4)
                if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) ink++
              return ink
            }),
          { timeout: 20_000 },
        )
        .toBeGreaterThan(500)
    })

    await test.step('市场深度写「不支持」和缺什么。', async () => {
      // 默认工作区不带盘口：从菜单加一个，接进联动组 A，跟图表看同一个品种。
      await page.getByRole('button', { name: '新建' }).click()
      await page.getByRole('menuitem', { name: '新面板' }).click()
      await page.getByRole('menuitem', { name: '市场深度', exact: true }).click()
      const added = main.getByRole('region', { name: /^市场深度/ })
      await added.getByRole('button', { name: '不联动' }).click()
      await page.getByRole('menu').getByText('联动组 A', { exact: true }).click()
      const depth = main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })
      await expect(depth).toContainText('不支持')
      await expect(depth).toContainText('这个数据源不提供盘口或逐笔')
      await expect(depth).toContainText('服务说：这个模拟数据源只提供 K 线')
    })

    await test.step('热力图写「不支持」和缺什么。', async () => {
      await page.getByRole('button', { name: '新建' }).click()
      await page.getByRole('menuitem', { name: '新面板' }).click()
      await page.getByRole('menuitem', { name: 'Heatmap', exact: true }).click()
      // 新开的热力图不联动：接进默认工作区的联动组 A，跟图表看同一个品种。
      const heatmap = main.getByRole('region', { name: /^Heatmap/ })
      await heatmap.getByRole('button', { name: '不联动' }).click()
      await page.getByRole('menu').getByText('联动组 A', { exact: true }).click()
      await expect(heatmap).toContainText('不支持')
      await expect(heatmap).toContainText('这个数据源不提供盘口')
      await expect(heatmap).toContainText('服务说：这个模拟数据源只提供 K 线')
    })
  })
})
