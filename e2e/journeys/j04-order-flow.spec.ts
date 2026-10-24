// SPDX-License-Identifier: AGPL-3.0-only
import { chart, expect, openAndConnect, test } from './app'

// J04 订单流盯盘（docs/product/journeys.md）：参考 ATAS X、OpenMarket。从全新浏览器起，连上模拟行情，
// 默认工作区已经有图表、市场深度、成交带（智能磁带），都在联动组 A；经「新建 › 新面板」加热力图并拖成独立的一格，
// 把图表切成足迹（成交量轨迹），四块看同一个品种；第 3、4 步见文件末尾的 fixme。
// 断言的都是用户看到的：各块标题里的品种、工具条上的联动组与图型、换品种以后的标题。

test('J04 订单流盯盘', async ({ page, lane }) => {
  void lane
  test.setTimeout(120_000)
  const depth = (code: string) => page.getByRole('region', { name: new RegExp(`^市场深度 ${code}`) })
  const tape = (code: string) => page.getByRole('region', { name: new RegExp(`^智能磁带 ${code}`) })
  const heatmap = (code: string) => page.getByRole('region', { name: new RegExp(`^Heatmap ${code}`) })

  await test.step('1. 连上模拟行情。', async () => {
    await openAndConnect(page)
    await expect(chart(page).getByRole('button', { name: '品种：SIM1USDT.P@sim' })).toBeVisible()
  })

  await test.step('2. 同一个品种开出市场深度、成交带、热力图、足迹图，四块在同一个联动组。', async () => {
    // 市场深度和成交带是默认工作区里就有的，都在联动组 A；热力图从「新建 › 新面板」开，开出来叠在图表那一格里，
    // 拖它的标签到右边缘，分成独立的一格，再在它的工具条上选联动组 A。
    await page.getByRole('button', { name: '新建' }).click()
    await page.getByRole('menuitem', { name: '新面板' }).click()
    await page.getByRole('menuitem', { name: 'Heatmap', exact: true }).click()
    const tab = page.getByRole('tab', { name: /^Heatmap/ })
    await expect(tab).toBeVisible()
    const from = (await tab.boundingBox())!
    const cell = (await page.getByRole('region', { name: /^Heatmap/ }).boundingBox())!
    await page.mouse.move(from.x + 20, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y - 30, { steps: 5 })
    await page.mouse.move(cell.x + cell.width - 40, cell.y + cell.height / 2, { steps: 10 })
    await page.mouse.up()
    await page
      .getByRole('region', { name: /^Heatmap/ })
      .getByRole('button', { name: '不联动' })
      .click()
    await page.getByRole('menu').getByText('联动组 A', { exact: true }).click()
    await expect(heatmap('SIM1USDT.P')).toBeVisible()

    // 图表切成足迹（图型菜单里叫「成交量轨迹」）。
    await chart(page).getByRole('button', { name: '图表类型：蜡烛' }).click()
    await page.getByRole('menu').getByText('成交量轨迹', { exact: false }).first().click()
    await expect(chart(page).getByRole('button', { name: /^图表类型：成交量轨迹/ })).toBeVisible()

    // 四块看的是同一个品种，工具条上的联动组都是 A。
    await expect(chart(page).getByRole('button', { name: '品种：SIM1USDT.P@sim' })).toBeVisible()
    await expect(depth('SIM1USDT.P')).toBeVisible()
    await expect(tape('SIM1USDT.P')).toBeVisible()
    for (const panel of [chart(page), depth('SIM1USDT.P'), tape('SIM1USDT.P'), heatmap('SIM1USDT.P')])
      await expect(panel.getByRole('button', { name: '联动组 A' })).toBeVisible()
  })
})

test.fixme('J04 第 3 步起：车道的时钟传不进订单流 Worker，完整应用里足迹图没有逐笔 #979', async ({ page, lane }) => {
  // 3. 足迹图上读得出数字和失衡。
  //    今天图上写「这个周期没有数据」（Worker 用真实的今天取逐笔，车道上今天没有成交）；#979 修好后补：
  //    把「内容」切到「无」、关「失衡高亮」，各自让画布的像素变了（格子里的数字、失衡的标记都在画布上，读得出来靠像素）。
  // 4. 换品种，四块一起换。
  //    这一步今天走得通（点自选里的 SIM2USDT，图表、市场深度、成交带、热力图的标题都换成 SIM2USDT.P，图还是足迹），
  //    但第 3 步起整段放进 fixme，修好 #979 后跟第 3 步一起放回主测试。
  void page
  void lane
})
