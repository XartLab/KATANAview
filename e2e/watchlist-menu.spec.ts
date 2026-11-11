// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自选列表名菜单照 TradingView 补齐（#1744 第三部分，tradingview.com/chart 实操，2026-11-11）：复制、改名、清空、新建列表、导入直接在菜单里做，
// 「打开列表…」（Shift+W）才是现在的管理窗。断言的是用户看得见的：列表名按钮上的名字、表里的行数、弹出的窗。

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]
const rows = (page: Page) => page.locator('.kc-wl-row')
const listButton = (page: Page, name?: string) => page.getByRole('button', { name: name ? `列表：${name}` : /^列表：/ })

async function open(page: Page) {
  await openPanel(page, { kind: 'watchlist', symbol: null, group: 'A', watchlists: lists, height: 640, toolbar: true })
  await expect(rows(page)).toHaveCount(4)
}
async function menu(page: Page, item: string) {
  await listButton(page).click()
  await page.getByRole('menuitem', { name: item }).click()
}

test('watchlist-name-menu 列表名菜单：复制 / 改名 / 清空 / 新建，都在菜单里做', async ({ page }) => {
  await open(page)
  await listButton(page).click()
  for (const item of ['复制列表', '改名', '添加分组', '清空列表…', '新建列表…', '导入列表…', '热门榜…', '打开列表…'])
    await expect(page.getByRole('menuitem', { name: item })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()

  // 复制：列表名换成副本，品种一样
  await menu(page, '复制列表')
  await expect(listButton(page, '主力 副本')).toBeVisible()
  await expect(rows(page)).toHaveCount(4)

  // 改名
  // 改名在面板头上原地做：列表名按钮换成输入框，回车存。
  await menu(page, '改名')
  const box = page.getByRole('textbox', { name: '列表的新名字' })
  await expect(box).toBeFocused()
  await box.fill('观察')
  await box.press('Enter')
  await expect(listButton(page, '观察')).toBeVisible()
  await expect(box).toBeHidden()

  // 清空：先问一句，确认后表里没有行
  await menu(page, '清空列表…')
  await page.getByRole('dialog', { name: '清空列表' }).getByRole('button', { name: '清空', exact: true }).click()
  await expect(rows(page)).toHaveCount(0)
  await expect(listButton(page, '观察')).toBeVisible()

  // 新建：换成新的空列表
  await menu(page, '新建列表…')
  const create = page.getByRole('dialog', { name: '新建列表' })
  await create.getByRole('textbox', { name: '新列表的名字' }).fill('空表')
  await create.getByRole('button', { name: '新建', exact: true }).click()
  await expect(listButton(page, '空表')).toBeVisible()
  await expect(rows(page)).toHaveCount(0)
})

test('watchlist-name-menu 面板头改名：Esc 放弃，失焦存；菜单里每个动作带图标，分三段', async ({ page }) => {
  await open(page)
  await page.locator('.kc-wl-list-tool').click()
  const menu = page.getByRole('menu').first()
  // 图标：动作项各有一个 svg；分隔线把「列表自己的动作」「新建与导入」「列表切换」「热门榜与打开」隔开。
  for (const name of ['复制列表', '改名', '添加分组', '清空列表…', '新建列表…', '导入列表…', '打开列表…'])
    await expect(menu.getByRole('menuitem', { name }).locator('svg').first()).toBeVisible()
  expect(await menu.getByRole('separator').count()).toBe(3)
  await page.getByRole('menuitem', { name: '改名' }).click()
  const box = page.getByRole('textbox', { name: '列表的新名字' })
  await box.fill('不要这个')
  await box.press('Escape')
  await expect(listButton(page, '主力')).toBeVisible()
  await menu.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: /^列表：/ }).click()
  await page.getByRole('menuitem', { name: '改名' }).click()
  await page.getByRole('textbox', { name: '列表的新名字' }).fill('改后')
  await page.getByRole('grid').click()
  await expect(listButton(page, '改后')).toBeVisible()
})

test('watchlist-list-marker 名字以表情开头的列表：面板头、快捷圆钮、菜单里都画那个表情；旗标列表不能改名', async ({
  page,
}) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    group: 'A',
    height: 640,
    toolbar: true,
    watchlists: [
      { id: 'w-a', name: '🚀 打新', items: [{ type: 'symbol', ref: SIMS[0] }], sort: null, favorite: true },
      { id: 'w-b', name: 'strong', items: [{ type: 'symbol', ref: SIMS[1] }], sort: null, favorite: true },
      { id: 'w-f', name: '红旗', items: [], sort: null, flag: 'red' },
    ],
  })
  await expect(page.locator('.kc-wl-list-tool .kc-wl-marker-emoji')).toHaveText('🚀')
  const chips = page.getByRole('toolbar', { name: '收藏的列表' })
  await expect(chips.getByRole('button', { name: '列表：🚀 打新' })).toHaveText('🚀')
  await expect(chips.getByRole('button', { name: '列表：strong' })).toHaveText('S')
  // 首字母不画在列表名旁边（只画旗和表情）。
  await chips.getByRole('button', { name: '列表：strong' }).click()
  await expect(page.locator('.kc-wl-list-tool .kc-wl-marker-initial')).toHaveCount(0)
  await chips.getByRole('button', { name: '列表：红旗' }).click()
  await page.locator('.kc-wl-list-tool').click()
  await expect(page.getByRole('menuitem', { name: '改名' })).toHaveAttribute('aria-disabled', 'true')
})

test('watchlist-name-menu 导入列表：选文件就建出新列表；认不出的弹说明', async ({ page }) => {
  await open(page)
  await listButton(page).click()
  // 菜单项要真的打开系统的选文件窗，再把文件交给它。
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: '导入列表…' }).click()
  await (
    await chooser
  ).setFiles({ name: '回来.txt', mimeType: 'text/plain', buffer: Buffer.from('SIM:SIM1USDT.P,SIM:SIM3USDT') })
  await expect(listButton(page, '回来')).toBeVisible()
  await expect(rows(page)).toHaveCount(2)

  await page
    .getByLabel('导入自选列表文件', { exact: true })
    .setInputFiles({ name: '带错.txt', mimeType: 'text/plain', buffer: Buffer.from('SIM:SIM2USDT.P,FOO:BAR') })
  const notice = page.getByRole('dialog', { name: '导入结果' })
  await expect(notice).toContainText('已导入「带错」：1 个品种；认不出 1 个：FOO:BAR')
  await notice.getByRole('button', { name: '知道了' }).click()
  await expect(listButton(page, '带错')).toBeVisible()
})

test('watchlist-name-menu Shift+W 和「打开列表…」都打开管理窗', async ({ page }) => {
  await open(page)
  await menu(page, '打开列表…')
  const dialog = page.getByRole('dialog', { name: '自选列表' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toBeHidden()

  await page.getByRole('grid').focus()
  await page.keyboard.press('Shift+W')
  await expect(dialog).toBeVisible()
})

test('watchlist-row-remove 行悬停出 × 移除钮，点了只移这一行', async ({ page }) => {
  await open(page)
  const second = rows(page).filter({ hasText: 'SIM2' })
  const remove = second.getByRole('button', { name: /^从列表移除：SIM2/ })
  // 没悬停时看不见；悬停这一行才出，别的行不出。
  await expect(remove).toHaveCSS('opacity', '0')
  await second.hover()
  await expect(remove).toHaveCSS('opacity', '1')
  const box = (await remove.boundingBox())!
  expect(box.width).toBeGreaterThan(10)
  expect(box.height).toBeGreaterThan(10)
  await expect(
    rows(page)
      .filter({ hasText: 'SIM3' })
      .getByRole('button', { name: /^从列表移除/ }),
  ).toHaveCSS('opacity', '0')
  await remove.click()
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).filter({ hasText: 'SIM2' })).toHaveCount(0)
  await expect(rows(page).filter({ hasText: 'SIM1' })).toHaveCount(1)
})

test('watchlist-deleted-list 清空后去掉的品种汇进「已删除的品种」，在打开列表窗的「其他」里，点开能看到', async ({
  page,
}) => {
  await open(page)
  await listButton(page).click()
  await page.getByRole('menuitem', { name: '清空列表…' }).click()
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await expect(rows(page)).toHaveCount(0)

  await menu(page, '打开列表…')
  const dialog = page.getByRole('dialog', { name: '自选列表' })
  await expect(dialog.getByText('其他', { exact: true })).toBeVisible()
  // 窗口右下角的个数不数它
  await expect(dialog.getByText('1 / 50')).toBeVisible()
  // 它只有「清空」，没有改名、删除、收藏
  await expect(dialog.getByRole('button', { name: '清空：已删除的品种' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '改名：已删除的品种' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '删除：已删除的品种' })).toHaveCount(0)
  await dialog
    .getByRole('button', { name: /已删除的品种/ })
    .first()
    .click()
  await expect(listButton(page, '已删除的品种')).toBeVisible()
  await expect(rows(page)).toHaveCount(4)
  // 面板头菜单里改名、复制、加分组都灰着
  await listButton(page).click()
  for (const item of ['复制列表', '改名', '添加分组'])
    await expect(page.getByRole('menuitem', { name: item })).toBeDisabled()
})
