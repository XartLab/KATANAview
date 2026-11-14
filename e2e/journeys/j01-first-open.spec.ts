// SPDX-License-Identifier: AGPL-3.0-only
import { chart, expect, openAndConnect, test } from './app'
import { openApp } from '../enter-app'

// J01 第一次打开到看见行情（docs/product/journeys.md）：参考 OpenMarket、TradingView 一打开就有数据，ATAS 的连接窗口。
// 全新浏览器打开，首屏就摆着连接入口，一键连上模拟行情，默认工作区（以行情为主，#1452）里图表、自选、市场深度都有内容，账户在页签里，再从菜单进训练场。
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
    await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
      timeout: 20_000,
    })
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价 \d/)
  })

  await test.step('3. 默认工作区以行情为主：图表、自选、市场深度都摆在首屏，连上以后有内容；账户在页签里。', async () => {
    // 自选不用点页签：就在右上，连上以后有内置列表。
    const watchlist = main.getByRole('region', { name: /^自选/ })
    await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible()
    expect(await watchlist.getByRole('row').count()).toBeGreaterThan(5)
    await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible()
    // 市场深度在右下，跟图表看同一个品种（联动组 A）。
    await expect(main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })).toBeVisible()
    // 右下那一格的页签：市场深度、仓位、订单、账户，停在市场深度；账户点开就在。
    const tabs = main.getByRole('tablist', { name: '格子内的面板' })
    await expect(tabs.getByRole('tab')).toHaveText([/^市场深度/, /^仓位/, /^订单/, /^账户/])
    await expect(tabs.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
    await tabs.getByRole('tab', { name: /^账户/ }).click()
    await expect(main.getByRole('region', { name: /^账户/ })).toBeVisible()
    // 运行中心、磁带、市场统计不在首屏，用户从目录里加。
    await expect(main.getByRole('region', { name: /^(运行中心|Smart Tape|市场统计)/ })).toHaveCount(0)
  })

  await test.step('4. 能主动进训练场，页面标着「合成行情」。', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '帮助' }).click()
    await page.getByRole('menuitem', { name: /^训练场/ }).click()
    await expect(page).toHaveURL(/\/training\//)
    await expect(page.getByRole('note')).toContainText('合成行情')
  })
})

test('J01 新开的面板跟着联动组看同一个品种', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible()
  // 从「新建 › 新面板」开一个磁带：不用再选品种、也不用再手动接联动组，直接是图表在看的那个品种。
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新面板' }).click()
  await page.getByRole('menuitem', { name: 'Smart Tape', exact: true }).click()
  const tape = page.getByRole('main').getByRole('region', { name: /^Smart Tape SIM1USDT\.P/ })
  await expect(tape).toBeVisible()
  await expect(tape.getByRole('button', { name: '联动组 A' })).toBeVisible()
  await expect(tape).not.toContainText('选择品种')
})

test.describe('数据源只有 K 线', () => {
  // 车道的模拟行情只给 K 线：服务的能力声明如实写缺逐笔、盘口、盘口历史（packages/service/src/dev/lanes.ts），前端没有任何假数据。
  test.use({ barsOnly: true })

  test('J01 第 5 步 数据源只有 K 线时，图表照常能用，订单簿和热力图写明缺什么数据', async ({ page, lane }) => {
    void lane
    test.setTimeout(90_000)
    const main = page.getByRole('main')

    await test.step('连上这个数据源，图表画出 K 线。', async () => {
      await openApp(page)
      await chart(page).getByRole('button', { name: '连接模拟行情' }).click()
      await expect(chart(page).getByRole('button', { name: /^品种：SIM1USDT-PERP\.SIM/ })).toBeVisible({
        timeout: 20_000,
      })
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
      // 默认工作区右下就是市场深度，跟图表同一个联动组 A。
      const depth = main.getByRole('region', { name: /^市场深度 SIM1USDT\.P/ })
      await expect(depth).toContainText('不支持')
      await expect(depth).toContainText('这个数据源不提供订单簿或逐笔')
      await expect(depth).toContainText('服务说：这个模拟数据源只提供 K 线')
    })

    await test.step('热力图写「不支持」和缺什么。', async () => {
      await page.getByRole('button', { name: '新建' }).click()
      await page.getByRole('menuitem', { name: '新面板' }).click()
      await page.getByRole('menuitem', { name: '热力图', exact: true }).click()
      // 新开的热力图跟着当前页签（图表）进联动组 A，直接看同一个品种，不用再手动接。
      const heatmap = main.getByRole('region', { name: /^热力图 SIM1USDT\.P/ })
      await expect(heatmap).toContainText('不支持')
      await expect(heatmap).toContainText('这个数据源不提供订单簿')
      await expect(heatmap).toContainText('服务说：这个模拟数据源只提供 K 线')
    })
  })
})
