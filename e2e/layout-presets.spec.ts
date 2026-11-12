// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'
import { openApp } from './enter-app'

// 多图排列预设与 Tab / Shift+Tab 切当前图（#706）：走完整界面（playwright.config.ts 的第三个 webServer），没有截图。
// 宽 1600：焦点窗格的角标在 1200 像素以上才画（shell.css 的 .kc-pane-brackets）。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const ARCHIVE_KEY = 'katana.console.workspace.v1'

// 两个空格子的存档（跟 keyboard-basics.spec.ts 一样）：从里面没有图的工作区开始，选了预设以后每一格都是新的空图。
test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([key, raw]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw)
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState())] as const,
  )
})

const slots = (page: Page) => page.locator('.kc-workspace-canvas [data-pane-id]')
const plotIn = (slot: Locator) => slot.locator('.kc-chart-plot')

// 布局在主菜单的「布局 ›」里（原先是顶栏上一颗 ⊞，2026-11-12 挪进菜单）。
async function choosePreset(page: Page, name: string) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menu', { name: '主菜单' }).getByRole('menuitem', { name: '布局' }).click()
  await page.getByRole('menu', { name: '布局' }).getByRole('menuitem', { name, exact: true }).click()
}

/** 用户看得见的「当前图」：这一格画着琥珀色的四个角标（有尺寸、颜色不透明），标题是亮色。 */
async function highlighted(slot: Locator): Promise<boolean> {
  return slot.evaluate((element) => {
    const corner = element.querySelector('.kc-pane-brackets i')
    if (!corner) return false
    const box = corner.getBoundingClientRect()
    const style = getComputedStyle(corner)
    return box.width > 0 && box.height > 0 && style.borderTopColor !== 'rgba(0, 0, 0, 0)' && style.display !== 'none'
  })
}

async function focusPlot(slot: Locator) {
  const plot = plotIn(slot)
  const box = (await plot.boundingBox())!
  // 点绘图区右下角的空白处：中间是空态的按钮，点它会打开品种搜索。
  await plot.click({ position: { x: box.width - 12, y: box.height - 12 } })
  await expect(plot).toBeFocused()
}

test('布局菜单选「2×2」：画布上是四张大小差不多的图表', async ({ page }) => {
  await openApp(page)
  await expect(slots(page)).toHaveCount(2)
  await choosePreset(page, '2×2')
  await expect(slots(page)).toHaveCount(4)
  await expect(page.locator('.kc-workspace-canvas .kc-chart-plot')).toHaveCount(4)
  const boxes = await Promise.all((await slots(page).all()).map(async (slot) => (await slot.boundingBox())!))
  for (const box of boxes) {
    expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(4)
    expect(Math.abs(box.height - boxes[0].height)).toBeLessThan(4)
    expect(box.width).toBeGreaterThan(500)
    expect(box.height).toBeGreaterThan(300)
  }
  // 两行两列：前两格在同一行，后两格在它们下面。
  expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(2)
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y + boxes[0].height - 2)
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width - 2)
  // 每一格都是空图：图例写「未选品种」，没连行情时是空态，不放样本行情。
  for (const slot of await slots(page).all()) await expect(slot.getByText('未选品种', { exact: true })).toBeVisible()
})

test('Shift+Tab 把当前图切到上一张，Tab 切到下一张；角标跟着走', async ({ page }) => {
  await openApp(page)
  await choosePreset(page, '2×2')
  const all = slots(page)
  await expect(all).toHaveCount(4)
  await focusPlot(all.nth(3))
  await expect.poll(() => highlighted(all.nth(3))).toBe(true)

  await page.keyboard.press('Shift+Tab')
  await expect(plotIn(all.nth(2))).toBeFocused()
  await expect.poll(() => highlighted(all.nth(2))).toBe(true)
  expect(await highlighted(all.nth(3))).toBe(false)

  await page.keyboard.press('Shift+Tab')
  await expect(plotIn(all.nth(1))).toBeFocused()
  await expect.poll(() => highlighted(all.nth(1))).toBe(true)
  expect(await highlighted(all.nth(2))).toBe(false)

  await page.keyboard.press('Tab')
  await expect(plotIn(all.nth(2))).toBeFocused()
  await expect.poll(() => highlighted(all.nth(2))).toBe(true)
  expect(await highlighted(all.nth(1))).toBe(false)
})

test('到头了不拦：最后一张图上按 Tab、第一张图上按 Shift+Tab，焦点照常离开绘图区，不切图', async ({ page }) => {
  await openApp(page)
  await choosePreset(page, '2×2')
  const all = slots(page)
  await expect(all).toHaveCount(4)

  await focusPlot(all.nth(3))
  await page.keyboard.press('Tab')
  await expect(plotIn(all.nth(3))).not.toBeFocused()
  for (const index of [0, 1, 2]) await expect(plotIn(all.nth(index))).not.toBeFocused()
  // 浏览器的焦点顺序往下走了一个：焦点在页面上某个可聚焦的控件上，而不是留在原地或回到别的图。
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  expect(await highlighted(all.nth(3))).toBe(true)

  await focusPlot(all.nth(0))
  await page.keyboard.press('Shift+Tab')
  await expect(plotIn(all.nth(0))).not.toBeFocused()
  for (const index of [1, 2, 3]) await expect(plotIn(all.nth(index))).not.toBeFocused()
  expect(await highlighted(all.nth(0))).toBe(true)
})
