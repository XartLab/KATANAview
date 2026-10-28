// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openChart } from './chart-pixels'
import { openPanel, SIM1 } from './support'

// 图标按钮的提示（#720）：悬停一会儿出提示框，写名字和快捷键（键帽）。断言用户看得到：提示框算出来可见、有尺寸，字对。
// 绘图栏的工具组悬停先展开组菜单（菜单每行就是名字与快捷键），提示在键盘移到按钮上时出。

const tip = (page: Page) => page.locator('.k-tip')

async function expectShown(box: Locator, text: string, keys: string[]) {
  await expect(box).toBeVisible({ timeout: 1_000 })
  await expect(box).toContainText(text)
  expect(await box.locator('kbd').allInnerTexts()).toEqual(keys)
  const shown = await box.evaluate((node) => {
    const style = getComputedStyle(node)
    const rect = node.getBoundingClientRect()
    return { visibility: style.visibility, display: style.display, width: rect.width, height: rect.height }
  })
  expect(shown.visibility).toBe('visible')
  expect(shown.display).not.toBe('none')
  expect(shown.width).toBeGreaterThan(0)
  expect(shown.height).toBeGreaterThan(0)
}

test('tooltip-chart-header: 悬停图表头「对象树」一秒内出提示，名字和快捷键', async ({ page }) => {
  // 宽到图表头的工具都摆得下（窄了「对象树」收进 ⋮）
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1600, height: 400, toolbar: true })
  await page.locator('.kc-tool[aria-label="对象树"]').hover()
  await expectShown(tip(page), '对象树', ['Alt', 'Shift', 'O'])
  // 移开就收起
  await page.mouse.move(0, 0)
  await expect(tip(page)).toHaveCount(0)
})

test('tooltip-drawing-rail: 绘图栏「线条 · 通道」：悬停展开的菜单有名字与快捷键；键盘移到按钮上出提示', async ({
  page,
}) => {
  await openChart(page)
  const trigger = page.locator('.kc-drawing-rail [aria-label^="线条 · 通道："]')
  await trigger.hover()
  const menu = page.getByRole('menu', { name: '线条 · 通道' })
  await expect(menu).toBeVisible()
  const row = menu.getByRole('menuitem', { name: /水平线/ }).first()
  await expect(row.locator('kbd')).toHaveText(['Alt', 'H'])
  // 选水平线：按钮换成它；菜单开着时不叠一个提示
  await row.click()
  await expect(tip(page)).toHaveCount(0)
  await page.mouse.move(0, 0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Shift')
  await page.locator('.kc-drawing-rail [aria-label="线条 · 通道：水平线"]').focus()
  await expectShown(tip(page), '水平线', ['Alt', 'H'])
})

test('tooltip-rail-button: 绘图栏的普通按钮（锁定全部绘图）悬停出提示', async ({ page }) => {
  await openChart(page)
  await page.locator('.kc-drawing-rail button[aria-label="锁定全部绘图"]').hover()
  await expectShown(tip(page), '锁定全部绘图', [])
})

test('tooltip-disabled: 禁用的按钮也出提示，说明为什么点不了（没选品种时的「转到日期」）', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: null, width: 1600, height: 400, toolbar: true })
  const button = page.locator('.kc-tool[aria-label="转到日期"]')
  await expect(button).toBeDisabled()
  await button.hover({ force: true })
  await expect(tip(page)).toBeVisible({ timeout: 1_000 })
  await expect(tip(page)).toContainText('没有图表数据')
})

test('tooltip-after-enable: 先禁用、后来才可点的按钮悬停也出提示（回放：服务的数据源清单到了才可点）', async ({
  page,
}) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1600, height: 400, toolbar: true })
  const button = page.locator('.kc-tool[aria-label="回放"]')
  await expect(button).toBeEnabled()
  await button.hover()
  await expectShown(tip(page), '回放：从过去的某一刻重放行情', [])
})
