// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { openSettingsTab } from '../support'
import { addPanelBelowAccounts, chart, expect, openAndConnect, test, showChart } from './app'

// J04 订单流盯盘（docs/product/journeys.md）：参考 ATAS X、OpenMarket。从全新浏览器起，连上模拟行情，
// 默认工作区只有图表（联动组 A）；经「新建 › 新面板」加市场深度、智能磁带、热力图并拖成独立的格子，
// 把图表切成足迹（成交量轨迹），四块看同一个品种；再读足迹格子里的数字与失衡，换品种四块一起换。
// 断言的都是用户看到的：各块标题里的品种、工具条上的联动组与图型、换品种以后的标题。

/** 图表主画布的指纹：画面变了它就变。 */
const plot = (page: Page) =>
  chart(page).evaluate((panel) => {
    const el = panel.querySelector('.kc-live-chart canvas') as HTMLCanvasElement
    const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
    let hash = 0
    for (let at = 0; at < data.length; at += 16)
      hash = (hash * 31 + data[at] + data[at + 1] * 7 + data[at + 2] * 13) | 0
    return hash
  })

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
    // 默认工作区不带市场深度和成交带：从「新建 › 新面板」加在账户下面，接进联动组 A；热力图从「新建 › 新面板」开，开出来叠在图表那一格里，
    // 拖它的标签到下边缘（图表要留够宽，工具条才不收起），分成独立的一格，再在它的工具条上选联动组 A。
    await addPanelBelowAccounts(page, '市场深度')
    await addPanelBelowAccounts(page, '智能磁带')
    await chart(page).locator('.kc-chart-plot').click()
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
    await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height - 30, { steps: 10 })
    await page.mouse.up()
    await page
      .getByRole('region', { name: /^Heatmap/ })
      .getByRole('button', { name: '不联动' })
      .click()
    await page.getByRole('menu').getByText('联动组 A', { exact: true }).click()
    await expect(heatmap('SIM1USDT.P')).toBeVisible()

    // 热力图拖走以后图表那一格剩下图表和自选，前台落在自选上：切回图表。
    await showChart(page)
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

  await test.step('3. 足迹图上读得出数字和失衡。', async () => {
    // 逐笔建出的足迹：图上不再写「这个周期没有数据」，格子里的数字和失衡的标记都画在画布上，读得出来靠像素：
    // 把「内容」切到「无」，格子里的数字没了；关「失衡高亮」，失衡的标记没了，画布各自变了。
    await expect(chart(page)).not.toContainText('这个周期没有数据')
    const withNumbers = await plot(page)
    await page.keyboard.press('Escape')
    await chart(page).getByRole('button', { name: '设置', exact: true }).click()
    await openSettingsTab(page, '成交量轨迹')
    const imbalance = page.getByRole('switch', { name: '失衡高亮' })
    await expect(imbalance).toBeChecked()
    await imbalance.click()
    await expect(imbalance).not.toBeChecked()
    await expect.poll(() => plot(page)).not.toBe(withNumbers)
    const withoutImbalance = await plot(page)
    await page.getByRole('combobox', { name: '内容' }).first().click()
    await page.getByRole('option', { name: '无', exact: true }).click()
    await expect.poll(() => plot(page)).not.toBe(withoutImbalance)
  })

  await test.step('4. 换品种，四块一起换。', async () => {
    await page.getByRole('tab', { name: /^自选/ }).click()
    await page
      .getByRole('region', { name: /^自选/ })
      .getByRole('row')
      .filter({ hasText: 'SIM2USDT' })
      .click()
    await showChart(page)
    await expect(chart(page).getByRole('button', { name: '品种：SIM2USDT.P@sim' })).toBeVisible()
    await expect(depth('SIM2USDT.P')).toBeVisible()
    await expect(tape('SIM2USDT.P')).toBeVisible()
    await expect(heatmap('SIM2USDT.P')).toBeVisible()
    await expect(chart(page).getByRole('button', { name: /^图表类型：成交量轨迹/ })).toBeVisible()
  })
})
