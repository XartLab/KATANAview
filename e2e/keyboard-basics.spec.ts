// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'
import { openApp } from './enter-app'

// 键盘基础（#476）：跳到主内容、分割条键盘恢复默认、页面标题带工作区名。走完整界面（playwright.config.ts 的第三个 webServer），没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const ARCHIVE_KEY = 'katana.console.workspace.v1'

// 两个空格子的存档（一条分割线），跟 multi-window.spec.ts 一样；只在还没有存档时放。
test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([key, raw]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState())] as const,
  )
})

test('Tab 第一下出现「跳到主内容」，回车后焦点到主区域', async ({ page }) => {
  await openApp(page)
  const main = page.getByRole('main')
  await expect(main).toBeVisible()
  await page.keyboard.press('Tab')
  const link = page.getByRole('link', { name: '跳到主内容' })
  await expect(link).toBeFocused()
  // 用户看得见：落在屏内、有尺寸
  const box = await link.boundingBox()
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.width).toBeGreaterThan(40)
  expect(box!.height).toBeGreaterThan(10)
  await page.keyboard.press('Enter')
  await expect(main).toBeFocused()
  // 没改路由
  expect(page.url()).not.toContain('#kc-main')
})

test('分割条拖动后，聚焦按 Enter 恢复默认位置（等价于双击）', async ({ page }) => {
  await openApp(page)
  const splitter = page.getByRole('separator').first()
  await expect(splitter).toBeVisible()
  const start = (await splitter.boundingBox())!
  const centerY = start.y + start.height / 2
  await page.mouse.move(start.x + start.width / 2, centerY)
  await page.mouse.down()
  await page.mouse.move(start.x + 200, centerY, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await splitter.boundingBox())!.x - start.x)).toBeGreaterThan(100)
  await splitter.focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => Math.abs((await splitter.boundingBox())!.x - start.x)).toBeLessThan(2)
})

test('页面标题带当前工作区名，切工作区和改名后跟着变', async ({ page }) => {
  await openApp(page)
  const tabs = page.getByRole('navigation', { name: '工作区' })
  const firstTab = tabs.locator('a.kc-tab').first()
  await expect(firstTab).toBeVisible()
  const firstName = (await firstTab.getAttribute('title'))!
  await expect(page).toHaveTitle(`${firstName} · KATANA Console`)

  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  const second = tabs.locator('a.kc-tab[aria-current="page"]')
  await expect(second).not.toHaveAttribute('title', firstName)
  const secondName = (await second.getAttribute('title'))!
  await expect(page).toHaveTitle(`${secondName} · KATANA Console`)

  await firstTab.click()
  await expect(page).toHaveTitle(`${firstName} · KATANA Console`)

  // 重命名标签（右键 → 重命名）
  await firstTab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /重命名/ }).click()
  await page.getByRole('textbox', { name: '标签名称' }).fill('夜盘')
  await page.keyboard.press('Enter')
  await expect(page).toHaveTitle('夜盘 · KATANA Console')
})

test('窗格菜单「移到右边 / 左边」：窗格真的换了位置，到头的方向置灰', async ({ page }) => {
  await openApp(page)
  const first = page.getByRole('region', { name: /窗格 1/ })
  const second = page.getByRole('region', { name: /窗格 2/ })
  await expect(first).toBeVisible()
  const xOf = async (pane: typeof first) => (await pane.boundingBox())!.x
  expect(await xOf(first)).toBeLessThan(await xOf(second))

  await first.locator('.kc-panel-header').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '面板菜单' })
  await menu.getByRole('menuitem', { name: '移动' }).hover()
  const move = page.getByRole('menu', { name: '移动' })
  await expect(move.getByRole('menuitem', { name: '移到左边' })).toBeDisabled()
  await move.getByRole('menuitem', { name: '移到右边' }).click()
  // 窗格 1 跑到了窗格 2 的右边。
  await expect.poll(async () => (await xOf(first)) > (await xOf(second))).toBe(true)

  await first.locator('.kc-panel-header').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '移动' }).hover()
  await expect(move.getByRole('menuitem', { name: '移到右边' })).toBeDisabled()
  await move.getByRole('menuitem', { name: '移到左边' }).click()
  await expect.poll(async () => (await xOf(first)) < (await xOf(second))).toBe(true)
})

test('没聚焦时「跳到主内容」在屏外', async ({ page }) => {
  await openApp(page)
  await expect(page.getByRole('main')).toBeVisible()
  const box = await page.getByRole('link', { name: '跳到主内容' }).boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(0)
})
