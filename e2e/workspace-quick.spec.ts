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
  await expect(tabs(page).first()).toContainText('夜盘')

  await tabs(page).first().dblclick()
  await page.getByRole('textbox', { name: '标签名称' }).fill('不要的名字')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('textbox', { name: '标签名称' })).toHaveCount(0)
  await expect(tabs(page).first()).toContainText('夜盘')
  await expect(tabs(page).first()).not.toContainText('不要的名字')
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
  await expect(menu.getByRole('menuitem')).toHaveText(['新工作区', names[1], names[0], '工作区管理…'])
  // 菜单开在标签栏「+」的位置：在「+」下方、左边缘贴着「+」。入场的轻升动画走完位置才定，所以重试到稳定。
  const plusButton = page.getByRole('button', { name: '新建', exact: true })
  await expect(async () => {
    const plus = (await plusButton.boundingBox())!
    const box = (await menu.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(plus.y + plus.height - 1)
    expect(box.y).toBeLessThan(plus.y + plus.height + 20)
    expect(Math.abs(box.x - plus.x)).toBeLessThan(40)
  }).toPass()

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

  // 收藏第三个：它排到最前，星亮成琥珀色。
  const amber = await page.evaluate(() => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--signal-amber)'
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
  const star = dialog.getByRole('button', { name: `收藏${names[2]}` })
  await expect(star).not.toHaveCSS('color', amber)
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await expect(star).toHaveCSS('color', amber)
  await expect(rows.nth(1)).toContainText(names[2])

  // 搜索：只剩名字含关键字的。
  const search = dialog.getByRole('searchbox', { name: '搜索工作区' })
  await search.fill(names[1])
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText(names[1])
  await search.fill('不存在的名字')
  await expect(dialog.getByText('没有匹配的工作区')).toBeVisible()
  // 没有结果就没有选中：导出、加载置灰。
  await expect(dialog.getByRole('button', { name: '加载' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '导出…' })).toBeDisabled()
  await search.fill('')
  await expect(dialog.getByRole('button', { name: '加载' })).toBeEnabled()

  // 收藏存进了存档：刷新后切到别的标签，. 菜单里「收藏的工作区」标题后面有被收藏的那个（正在看的不重复列，已收藏的也不再出现在「最近」里）。
  await dialog.getByRole('button', { name: '关闭' }).first().click()
  await expect(dialog).toBeHidden()
  await page.reload()
  await tabs(page).first().click()
  await expect(page).toHaveTitle(`${names[0]} · KATANA Console`)
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('.')
  const menu = page.getByRole('menu', { name: '工作区快捷菜单' })
  await expect(menu.getByRole('menuitem')).toHaveText(['新工作区', names[1], names[2], '工作区管理…'])
  const heading = menu.getByText('收藏的工作区')
  await expect(heading).toBeVisible()
  const starred = menu.getByRole('menuitem', { name: names[2] })
  await expect(starred).toBeVisible()
  await expect(async () => {
    expect((await starred.boundingBox())!.y).toBeGreaterThan((await heading.boundingBox())!.y)
  }).toPass()
})

test('菜单收起后焦点回到打开前的地方：图表上按 . 再 Esc；选工作区管理…关掉窗口', async ({ page }) => {
  await openApp(page)
  // 图表上：加一个图表面板，焦点放在它的工具条按钮上。
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menu', { name: '新面板' }).getByRole('menuitem', { name: '图表', exact: true }).click()
  const typeButton = page.getByRole('button', { name: /^图表类型/ }).first()
  await typeButton.focus()
  await expect(typeButton).toBeFocused()
  await page.keyboard.press('.')
  const menu = page.getByRole('menu', { name: '工作区快捷菜单' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(typeButton).toBeFocused()

  // 选「工作区管理…」，关掉对话框，焦点回到原处。
  await typeButton.focus()
  await page.keyboard.press('.')
  await page.getByRole('menuitem', { name: '工作区管理…' }).click()
  const dialog = page.getByRole('dialog', { name: '工作区' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(typeButton).toBeFocused()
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
