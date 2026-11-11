// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自选的收藏列表、彩色旗标、导入导出 .txt（#703，对齐表 TradingView 8.6、8.7、8.8）。测试台的宿主跟应用走同一个列表纯函数。
// 打旗：右键 SIM1 →「旗标 › 红旗」，列表选择器里出现「红旗」、选它只剩 SIM1，行上画着红旗；收藏「红旗」后它排到选择器第一。
// 导出「主力」再把下载的文件导入，新列表的品种跟原来一样；文件里多一项认不出的，导入后列出来。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
const rows = (page: Page) => page.locator('.kc-wl-row')
const refs = (page: Page) => rows(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.ref))

async function open(page: Page) {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    watchlists: lists,
    height: 320,
    toolbar: true,
    settings: { layout: 'table' },
  })
  await expect(rows(page)).toHaveCount(4)
}

/** 右键表的空白处 → 管理列表。 */
async function manage(page: Page) {
  const box = (await page.getByRole('grid').boundingBox())!
  await page.mouse.click(box.x + 100, box.y + box.height - 10, { button: 'right' })
  await page.getByRole('menuitem', { name: '管理列表…' }).click()
}

async function switchTo(page: Page, name: string) {
  await page.locator('.kc-wl-list-tool').click()
  await page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name} \\d+$`) }).click()
}

test('watchlist-flag-favorite', async ({ page }) => {
  await open(page)
  await rows(page).filter({ hasText: 'SIM1' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '红旗' }).click()
  await expect(rows(page).filter({ hasText: 'SIM1' }).locator('.kc-wl-flag.is-flag-red')).toBeVisible()
  await expect(rows(page).locator('.kc-wl-flag')).toHaveCount(1)

  await switchTo(page, '红旗')
  await expect.poll(() => refs(page)).toEqual([SIMS[0]])

  // 收藏「红旗」：选择器里排到第一
  await page.locator('.kc-wl-list-tool').click()
  await page.getByRole('menuitemcheckbox', { name: '收藏：红旗' }).click()
  // 列表切换那一段在动作之后，它的第一项就是排最前的那张列表。
  const names = page.getByRole('menu').getByRole('menuitemcheckbox').locator('.k-pop-label')
  await expect(names.first()).toHaveText('红旗')
  await page.keyboard.press('Escape')

  // 改成蓝旗：红旗列表空了，蓝旗里有它
  await switchTo(page, '主力')
  await rows(page).filter({ hasText: 'SIM1' }).click({ button: 'right' })
  // 照 TradingView：右键菜单最上面一排七个色点，点一个就改成那种旗。
  await page.getByRole('menuitem', { name: '蓝旗' }).click()
  await expect(rows(page).filter({ hasText: 'SIM1' }).locator('.kc-wl-flag.is-flag-blue')).toBeVisible()
  await switchTo(page, '红旗')
  await expect(rows(page)).toHaveCount(0)
})

test('watchlist-import-export', async ({ page }) => {
  await open(page)
  await manage(page)
  const dialog = page.getByRole('dialog', { name: '自选列表' })
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '导出：主力' }).click()
  const file = await download
  // 文件名是「主力.txt」；无头 Chromium 对非 ASCII 的 download 名字报成 download（本机实测），这里不断言名字。
  const text = await readFile((await file.path())!, 'utf8')
  expect(text).toBe('SIM:SIM1USDT.P,SIM:SIM2USDT.P,SIM:SIM3USDT,SIM:SIM4USDT')

  // 原样导入：新列表「回来」，品种跟主力一样
  await dialog
    .getByLabel('导入自选列表文件')
    .setInputFiles({ name: '回来.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(dialog.getByRole('status')).toHaveText('已导入「回来」：4 个品种')
  await expect(dialog.getByRole('listitem').filter({ hasText: '回来' })).toBeVisible()
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect.poll(() => refs(page)).toEqual(SIMS)
  await expect(page.getByRole('button', { name: '列表：回来' })).toBeVisible()

  // 多一项认不出的：列出来
  await manage(page)
  await dialog
    .getByLabel('导入自选列表文件')
    .setInputFiles({ name: '带错.txt', mimeType: 'text/plain', buffer: Buffer.from(`${text},FOO:BAR`) })
  await expect(dialog.getByRole('status')).toHaveText('已导入「带错」：4 个品种；认不出 1 个：FOO:BAR')
})

test('chart-legend-symbol-note', async ({ page }) => {
  // 图表图例上的笔记入口（8.11）：没写时悬停品种那一行才出来；写了以后一直显示，悬停是全文。
  await openPanel(page, { kind: 'chart', symbol: SIMS[0], width: 900, height: 360 })
  const legend = page.locator('.kc-legend-row.is-symbol')
  await expect(legend).toBeVisible()
  const button = legend.locator('.kc-legend-notebtn')
  await expect(button).toBeHidden()
  await legend.hover()
  await page.getByRole('button', { name: '写笔记' }).click()
  const dialog = page.getByRole('dialog', { name: `笔记 · ${SIMS[0]}` })
  await dialog.getByRole('textbox', { name: '笔记内容' }).fill('周线级别看多')
  await dialog.getByRole('button', { name: '存' }).click()
  await expect(dialog).toBeHidden()
  await page.mouse.move(0, 0)
  await expect(page.getByRole('button', { name: '笔记', exact: true })).toBeVisible()
  await expect(button).toHaveAttribute('title', '周线级别看多')
})
