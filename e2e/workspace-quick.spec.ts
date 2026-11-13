// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'

// 工作区标签的快捷操作（#726）：双击改名、`.` 快捷菜单、工作区管理的搜索与收藏、「新面板」菜单头的面板数。走完整界面，没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const ARCHIVE_KEY = 'katana.console.workspace.v1'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([key, raw]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState())] as const,
  )
})

const tabs = (page: Page) => page.getByRole('navigation', { name: '工作区' }).locator('a.kc-tab')

/** 再开两个标签：一共三个工作区。 */
async function threeTabs(page: Page) {
  for (let n = 0; n < 2; n++) {
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: '新标签' }).click()
    await expect(tabs(page)).toHaveCount(n + 2)
  }
}

test('双击标签就地改名：Enter 确认，Esc 取消', async ({ page }) => {
  await openApp(page)
  const first = tabs(page).first()
  await first.dblclick()
  const input = page.getByRole('textbox', { name: '标签名称' })
  await expect(input).toBeFocused()
  await input.fill('夜盘')
  await page.keyboard.press('Enter')
  await expect(page).toHaveTitle('夜盘 · KATANA Console')
  await expect(tabs(page).first()).toHaveAttribute('title', '夜盘')

  await tabs(page).first().dblclick()
  await page.getByRole('textbox', { name: '标签名称' }).fill('不要的名字')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('textbox', { name: '标签名称' })).toHaveCount(0)
  await expect(tabs(page).first()).toHaveAttribute('title', '夜盘')
})

test('按 . 在「+」处弹出快捷菜单：新工作区、最近、工作区管理…；点最近的切过去', async ({ page }) => {
  await openApp(page)
  await threeTabs(page)
  // 第三个在看；最近 = 其余两个，最近打开的（第二个）在前。
  const names = await tabs(page).evaluateAll((links) => links.map((link) => link.getAttribute('title') ?? ''))
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('.')
  const menu = page.getByRole('menu', { name: '工作区快捷菜单' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '新工作区' })).toBeEnabled()
  await expect(menu.getByRole('menuitem', { name: '工作区管理…' })).toBeVisible()
  const recents = await menu.getByRole('menuitem').allInnerTexts()
  expect(recents.slice(1, 3)).toEqual([names[1], names[0]])
  // 菜单开在标签栏「+」的位置：顶栏里，贴着「+」。
  const plus = (await page.getByRole('button', { name: '新建', exact: true }).boundingBox())!
  const box = (await menu.boundingBox())!
  expect(Math.abs(box.x - plus.x)).toBeLessThan(40)
  expect(box.y).toBeLessThan(plus.y + plus.height + 20)

  await menu.getByRole('menuitem', { name: names[0] }).click()
  await expect(page).toHaveTitle(`${names[0]} · KATANA Console`)
  await expect(menu).toBeHidden()
})

test('. 在文字输入框里是打字，不弹菜单', async ({ page }) => {
  await openApp(page)
  await tabs(page).first().dblclick()
  const input = page.getByRole('textbox', { name: '标签名称' })
  await input.fill('a')
  await page.keyboard.press('.')
  await expect(input).toHaveValue('a.')
  await expect(page.getByRole('menu', { name: '工作区快捷菜单' })).toHaveCount(0)
})

test('工作区管理：搜索按名称过滤，收藏星把工作区排前面并出现在 . 菜单里，刷新后还在', async ({ page }) => {
  await openApp(page)
  await threeTabs(page)
  const names = await tabs(page).evaluateAll((links) => links.map((link) => link.getAttribute('title') ?? ''))
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('.')
  await page.getByRole('menuitem', { name: '工作区管理…' }).click()
  const dialog = page.getByRole('dialog', { name: '工作区' })
  const rows = dialog.getByRole('grid', { name: '本机工作区' }).getByRole('row')
  await expect(rows).toHaveCount(4) // 表头 + 三行
  await expect(rows.nth(1)).toContainText(names[0])

  // 收藏第三个：它排到最前。
  await dialog.getByRole('button', { name: `收藏${names[2]}` }).click()
  await expect(dialog.getByRole('button', { name: `收藏${names[2]}` })).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.nth(1)).toContainText(names[2])

  // 搜索：只剩名字含关键字的。
  const search = dialog.getByRole('searchbox', { name: '搜索工作区' })
  await search.fill(names[1])
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText(names[1])
  await search.fill('不存在的名字')
  await expect(dialog.getByText('没有匹配的工作区')).toBeVisible()
  await search.fill('')

  // 收藏存进了存档：刷新后 . 菜单里仍有「收藏的工作区」。
  await dialog.getByRole('button', { name: '关闭' }).first().click()
  await expect(dialog).toBeHidden()
  await page.reload()
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('.')
  const menu = page.getByRole('menu', { name: '工作区快捷菜单' })
  await expect(menu.getByText('收藏的工作区')).toBeVisible()
})

test('「新面板」菜单头写本工作区有几个面板', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await expect(page.getByText('本工作区 0 个面板')).toBeVisible()
  await page.getByRole('menu', { name: '新面板' }).getByRole('menuitem').first().click()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await expect(page.getByText('本工作区 1 个面板')).toBeVisible()
})
