// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './app'

// J02 自选与看图（docs/product/journeys.md）：参考 TradingView 自选。从全新浏览器起，经首屏连上模拟行情，
// 搜一个品种加进自选，点自选里的一行让图表换过去，换周期、换图型，再叠一个对比品种。
// 断言的都是用户看到的：自选里的行、各面板标题里的品种、工具条上的字、图上的像素、图例里的行。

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

test('J02 自选与看图', async ({ page, lane }) => {
  void lane
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const rows = watchlist.getByRole('row')

  await test.step('1. 连上模拟行情', async () => {
    await openAndConnect(page)
    // 默认工作区里自选就在右上（#1452），不用点页签。
    await expect(rows.filter({ hasText: 'SIM2USDT' })).toBeVisible()
  })

  await test.step('2. 搜一个品种，加进自选', async () => {
    await expect(rows.filter({ hasText: '920999' })).toHaveCount(0)
    // 自选在宽格子里，「添加品种」直接在工具条上，不收进「更多工具」。
    await watchlist.getByRole('button', { name: '添加品种' }).click()
    await page.keyboard.type('920999')
    const found = page.getByRole('dialog').getByRole('row', { name: /920999/ })
    await expect(found).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(found).toContainText('已在列表里')
    await page.keyboard.press('Escape')
    await expect(rows.filter({ hasText: '920999' })).toBeVisible()
  })

  await test.step('3. 点自选里的一行，图表换到这个品种', async () => {
    await rows.filter({ hasText: 'SIM2USDT' }).click()
    await expect(chart(page).getByRole('button', { name: '品种：SIM2USDT-PERP.SIM' })).toBeVisible()
  })

  await test.step('4. 换周期、换图型，图上看得到变化', async () => {
    const before = await plot(page)
    await chart(page).getByRole('button', { name: '1h', exact: true }).click()
    await expect(chart(page).getByRole('button', { name: '时间框架：1h' })).toBeVisible()
    await expect.poll(() => plot(page)).not.toBe(before)
    const candles = await plot(page)
    await chart(page).getByRole('button', { name: '图表类型：蜡烛' }).click()
    await page.getByRole('menuitemcheckbox', { name: '线 Shift+L' }).click()
    await expect(chart(page).getByRole('button', { name: /^图表类型：线/ })).toBeVisible()
    await expect.poll(() => plot(page)).not.toBe(candles)
  })

  await test.step('5. 叠一个对比品种，图例里看得到它', async () => {
    await chart(page).getByRole('button', { name: '覆盖层' }).click()
    await page.getByRole('menuitem', { name: /^叠加品种/ }).click()
    await page.keyboard.type('SIM3')
    await page.getByRole('dialog').getByRole('row', { name: /SIM3/ }).first().click()
    await expect(chart(page).locator('.kc-legend-row.is-compare')).toContainText('SIM3')
  })

  await test.step('6. 图表聚焦时逐键敲 A 股简称的拼音首字母，回车换过去（#2235）', async () => {
    // 车道里的模拟沪主板（605990.XSHG，简称「模拟沪主板」）：mnhzb 是它的首字母；深主板、创业板等别的模拟品种首字母不同。
    await chart(page)
      .locator('.kc-chart-plot')
      .click({ position: { x: 200, y: 200 } })
    await page.keyboard.press('m')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    for (const letter of 'nhzb') await page.keyboard.press(letter)
    await expect(dialog.getByRole('searchbox').or(dialog.getByRole('textbox')).first()).toHaveValue(/^mnhzb$/i)
    await expect(dialog.getByRole('row').first()).toContainText('605990')
    await page.keyboard.press('Enter')
    await expect(chart(page).getByRole('button', { name: '品种：605990.XSHG' })).toBeVisible()
  })
})

test('J02 F10 看当前品种的资料；「.」快捷菜单、工作区管理开着时不办（#2289 审查）', async ({ page, lane }) => {
  void lane
  const details = page.getByRole('region', { name: /^品种详情/ })
  // 从页面主体发 F10，不经焦点：真按 F10 时焦点在菜单或对话框里，监听里的 closest 已经挡住；
  // 这里证明挡住它的是「快捷菜单、管理窗口开着」这件事本身（跟键盘精灵那一支同一套条件）。
  const f10FromBody = () =>
    page.evaluate(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F10', code: 'F10', bubbles: true, cancelable: true }),
      )
      // 等两帧：状态是同步改的，界面在下一帧画出来，之后再断言「没变」才算数。
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })

  await test.step('1. 连上模拟行情，品种详情退出联动组：F10 办了，它会被接回图表的组 A', async () => {
    await openAndConnect(page)
    await details.getByRole('button', { name: '联动组 A' }).click()
    await page.getByRole('menuitemcheckbox', { name: '不联动' }).click()
    await expect(details.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
    // 点品种详情时焦点格子换成了它；F10 从焦点格子取品种，焦点要回到图表那一格。
    await chart(page)
      .locator('.kc-chart-plot')
      .click({ position: { x: 200, y: 200 } })
  })

  await test.step('2. 「.」快捷菜单开着时 F10 不办', async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('.')
    const menu = page.getByRole('menu', { name: '工作区快捷菜单' })
    await expect(menu).toBeVisible()
    await f10FromBody()
    await expect(menu).toBeVisible()
    await expect(details.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
  })

  await test.step('3. 工作区管理开着时 F10 不办', async () => {
    await page.getByRole('menuitem', { name: '工作区管理…' }).click()
    const manager = page.getByRole('dialog')
    await expect(manager).toBeVisible()
    await f10FromBody()
    await expect(manager).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(manager).toBeHidden()
    await expect(details.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
  })

  await test.step('4. 都关上以后 F10 办了：品种详情接回图表的联动组', async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('F10')
    await expect(details.getByRole('button', { name: '联动组 A' })).toBeVisible()
  })
})
