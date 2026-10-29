// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { matches, openChart, remember, steady } from './chart-pixels'

// 画线快捷键（#698）：图表获得焦点时按 Alt+H / Alt+C / Alt+F / Alt+Shift+R 拿起对应工具，在图上点完，
// 主层画布上出现新像素（跟按键前逐像素比）、对象树里多一项。每个键一条用例。

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

/** 对象树里列出的绘图名（Alt+Shift+O 打开）。 */
async function objectNames(page: Page) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+Shift+KeyO')
  const dialog = page.getByRole('dialog', { name: '对象树' })
  await expect(dialog).toBeVisible()
  const names = await dialog.locator('.kc-object-row[data-object^="dw_"] .kc-object-name').allInnerTexts()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  return names
}

async function drawWithKey(page: Page, key: string, tool: string, points: [number, number][]) {
  await openChart(page)
  expect(await objectNames(page)).toEqual([])
  await steady(page)
  await remember(page, 'before')
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press(key)
  await expect(page.locator('.kc-chart-armed')).toContainText(tool)
  for (const [x, y] of points) await plotClick(page, x, y)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  expect(await matches(page, 'before', [0])).toBe(false)
  expect(await objectNames(page)).toEqual([tool])
}

test('draw-hotkey-alt-h: Alt+H 画水平线', async ({ page }) => {
  await drawWithKey(page, 'Alt+KeyH', '水平线', [[300, 200]])
})

test('draw-hotkey-alt-c: Alt+C 画十字线', async ({ page }) => {
  await drawWithKey(page, 'Alt+KeyC', '十字线', [[300, 200]])
})

test('draw-hotkey-alt-f: Alt+F 画斐波那契回撤', async ({ page }) => {
  await drawWithKey(page, 'Alt+KeyF', '斐波那契回撤', [
    [150, 250],
    [450, 120],
  ])
})

test('draw-hotkey-alt-shift-r: Alt+Shift+R 画矩形', async ({ page }) => {
  await drawWithKey(page, 'Alt+Shift+KeyR', '矩形', [
    [150, 120],
    [450, 250],
  ])
})
