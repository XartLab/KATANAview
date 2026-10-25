// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady } from './chart-pixels'

// 绘图工具（#156）：绘图栏拿起工具，在图上单击落点画出来；选中后 Delete 删掉，Esc 放下工具。
// 绘图的默认颜色是 TradingView 出厂的蓝（#2962ff），画在主层画布上；K 线、网格、坐标轴都不是这个颜色。

const BLUE = near('#2962ff', true)

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

test('chart-drawing-trend-line', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const around = { x0: 290, y0: 170, x1: 310, y1: 200 }
  expect((await scan(page, 0, around, BLUE)).hits).toBe(0)

  // 绘图栏的工具组悬停展开，从菜单里挑趋势线（菜单随之收起）。
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
  await plotClick(page, 150, 250)
  await plotClick(page, 450, 120)
  // 画完工具自己放下，线画在两点之间（中点附近有蓝色像素）。
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)

  // 新画的线是选中的：Delete 删掉。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBe(0)
})

test('chart-drawing-horizontal-line', async ({ page }) => {
  // Alt+H 拿起水平线，单击一下就画好，横贯整个绘图区；Esc 先取消选中，再按什么也不删。
  await openChart(page)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+KeyH')
  await expect(page.locator('.kc-chart-armed')).toContainText('水平线')
  await plotClick(page, 300, 200)
  const line = await scan(page, 0, { x0: 0, y0: 190, x1: 600, y1: 210 }, BLUE)
  expect(line.x1 - line.x0).toBeGreaterThan(500)

  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Delete')
  await steady(page)
  expect((await scan(page, 0, { x0: 0, y0: 190, x1: 600, y1: 210 }, BLUE)).hits).toBeGreaterThan(0)
})

// 文字类图形的行内编辑（#1038）：落点时开编辑框，Enter 确认、Shift+Enter 换行、Esc 收场、失焦确认；双击已有的改字。
// 文字默认是 TradingView 出厂的蓝（#2962ff），画在主层画布上，所以数蓝色像素就是数画出来的字。

async function pickText(page: Page, tool: string) {
  await page.getByRole('button', { name: /^文本：/ }).hover()
  await page.getByRole('menuitem', { name: tool, exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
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

const TEXT_AREA = { x0: 290, y0: 180, x1: 420, y1: 230 }

test('chart-drawing-text-edit', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  expect((await scan(page, 0, TEXT_AREA, BLUE)).hits).toBe(0)

  // 选「文本」点图：编辑框开在落点上，打「ABC」回车，画布出现字的像素，对象树多一项。
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  const editor = page.getByRole('textbox', { name: '文字' })
  await expect(editor).toBeFocused()
  const box = (await editor.boundingBox())!
  const plot = (await page.locator('.kc-live-chart').boundingBox())!
  // 编辑框贴着落点：左边在落点处，第一行字落在落点这一行上。
  expect(Math.abs(box.x - (plot.x + 300))).toBeLessThan(2)
  expect(box.y).toBeLessThan(plot.y + 200)
  expect(box.y + box.height).toBeGreaterThan(plot.y + 200)
  await page.keyboard.type('ABC')
  await page.keyboard.press('Enter')
  await expect(editor).toHaveCount(0)
  await steady(page)
  expect((await scan(page, 0, TEXT_AREA, BLUE)).hits).toBeGreaterThan(20)
  expect(await objectNames(page)).toEqual(['文本'])

  // 双击它改成「XYZ」：编辑框里是原来的字；改完回车，画布上的字像素换了一批。
  const before = await scan(page, 0, TEXT_AREA, BLUE)
  await page.mouse.dblclick(plot.x + (before.x0 + before.x1) / 2, plot.y + (before.y0 + before.y1) / 2)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('ABC')
  await page.keyboard.press('Control+KeyA')
  await page.keyboard.type('XYZ')
  await page.keyboard.press('Enter')
  await steady(page)
  const after = await scan(page, 0, TEXT_AREA, BLUE)
  expect(after.hits).toBeGreaterThan(20)
  expect(after.hits).not.toBe(before.hits)
  expect(await objectNames(page)).toEqual(['文本'])
})

test('chart-drawing-text-escape', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  // 一个字没打就按 Esc：不留空图形，对象树里没有它。
  await pickText(page, '便签')
  await plotClick(page, 300, 200)
  await plotClick(page, 380, 160)
  const editor = page.getByRole('textbox', { name: '便签内容' })
  await expect(editor).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  expect(await objectNames(page)).toEqual([])

  // 已有的文字，改了又按 Esc：放弃这次改动。
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  await page.keyboard.type('ABC')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('def')
  await expect(page.getByRole('textbox', { name: '文字' })).toHaveValue('ABC\ndef')
  await page.keyboard.press('Enter')
  await steady(page)
  const plot = (await page.locator('.kc-live-chart').boundingBox())!
  const ink = await scan(page, 0, TEXT_AREA, BLUE)
  const middle = { x: plot.x + (ink.x0 + ink.x1) / 2, y: plot.y + (ink.y0 + ink.y1) / 2 }
  await page.mouse.dblclick(middle.x, middle.y)
  const again = page.getByRole('textbox', { name: '文字' })
  await expect(again).toHaveValue('ABC\ndef')
  await page.keyboard.type('zzz')
  await page.keyboard.press('Escape')
  await expect(again).toHaveCount(0)
  await page.mouse.dblclick(middle.x, middle.y)
  await expect(again).toHaveValue('ABC\ndef')
})

test('chart-drawing-text-blur', async ({ page }) => {
  // 失焦确认：打了字，点到图上别处，字留下。
  await openChart(page, { showDrawingRail: true })
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  await page.keyboard.type('ABC')
  await plotClick(page, 500, 330)
  await expect(page.getByRole('textbox', { name: '文字' })).toHaveCount(0)
  await steady(page)
  expect((await scan(page, 0, TEXT_AREA, BLUE)).hits).toBeGreaterThan(20)
})
