// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady, type Box } from './chart-pixels'

// 画线快捷键（#698）：图表获得焦点时按 Alt+H / Alt+C / Alt+F / Alt+Shift+R 拿起对应工具，在图上点完，
// 画布上出现绘图的蓝色像素、对象树里多一项。每个键一条用例；画之前先量到那块区域没有蓝色，排除"本来就有"。

const BLUE = near('#2962ff', true)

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

async function drawWithKey(page: Page, key: string, tool: string, points: [number, number][], area: Box) {
  await openChart(page)
  expect((await scan(page, 0, area, BLUE)).hits).toBe(0)
  expect(await objectNames(page)).toEqual([])
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press(key)
  await expect(page.locator('.kc-chart-armed')).toContainText(tool)
  for (const [x, y] of points) await plotClick(page, x, y)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  expect((await scan(page, 0, area, BLUE)).hits).toBeGreaterThan(0)
  expect(await objectNames(page)).toEqual([tool])
}

test('draw-hotkey-alt-h: Alt+H 画水平线', async ({ page }) => {
  await drawWithKey(page, 'Alt+KeyH', '水平线', [[300, 200]], { x0: 0, y0: 190, x1: 600, y1: 210 })
})

test('draw-hotkey-alt-c: Alt+C 画十字线', async ({ page }) => {
  await drawWithKey(page, 'Alt+KeyC', '十字线', [[300, 200]], { x0: 290, y0: 150, x1: 310, y1: 250 })
})

test('draw-hotkey-alt-f: Alt+F 画斐波那契回撤', async ({ page }) => {
  await drawWithKey(
    page,
    'Alt+KeyF',
    '斐波那契回撤',
    [
      [150, 250],
      [450, 120],
    ],
    { x0: 160, y0: 100, x1: 440, y1: 270 },
  )
})

test('draw-hotkey-alt-shift-r: Alt+Shift+R 画矩形', async ({ page }) => {
  await drawWithKey(
    page,
    'Alt+Shift+KeyR',
    '矩形',
    [
      [150, 120],
      [450, 250],
    ],
    { x0: 140, y0: 170, x1: 160, y1: 200 },
  )
})
