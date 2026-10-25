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

// 选中绘图的编辑条（#1039，照 OpenTrader 的 SelectedToolbar）：画一条趋势线，画完它是选中的，编辑条出现；
// 从颜色面板挑色块、从线宽菜单挑档位，画布上那条线的像素跟着变；删除后线没了、对象树少一项。

const RED = near('#f23645', true)
const around = { x0: 290, y0: 170, x1: 310, y1: 200 }
const whole = { x0: 0, y0: 0, x1: 640, y1: 400 }

async function drawTrendLine(page: Page) {
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, 150, 250)
  await plotClick(page, 450, 120)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

const editBar = (page: Page) => page.getByRole('toolbar', { name: '绘图编辑条' })

test('chart-drawing-edit-bar-color', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await expect(editBar(page)).toHaveCount(0)
  await drawTrendLine(page)
  await expect(editBar(page)).toBeVisible()
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)

  // 颜色面板第二行第一个色块（调色板的基色红 #F23645）：线整条换成这个颜色。
  await editBar(page).getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)

  // 点空白处取消选中，编辑条收起；线还在。
  await plotClick(page, 560, 330)
  await expect(editBar(page)).toHaveCount(0)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)
})

test('chart-drawing-edit-bar-width-and-style', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const bar = editBar(page)
  const thin = (await scan(page, 0, whole, BLUE)).hits
  expect(thin).toBeGreaterThan(0)

  // 趋势线默认 2px；换成 4px，线上的蓝色像素多出一倍左右。
  await expect(bar.getByRole('button', { name: '线宽', exact: true })).toContainText('2px')
  await bar.getByRole('button', { name: '线宽', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '4px', exact: true }).click()
  await steady(page)
  const thick = (await scan(page, 0, whole, BLUE)).hits
  expect(thick).toBeGreaterThan(thin * 1.5)
  await expect(bar.getByRole('button', { name: '线宽', exact: true })).toContainText('4px')

  // 换成虚线：实线是连着的，虚线断开，同样 4px 的线上蓝色像素少一截。
  await bar.getByRole('button', { name: '线型', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '虚线', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeLessThan(thick * 0.85)
})

test('chart-drawing-edit-bar-lock-hide-delete', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const bar = editBar(page)

  // 锁定以后删除按钮灰着；解锁再删，线没了，编辑条跟着收起。
  await bar.getByRole('button', { name: '锁定', exact: true }).click()
  await expect(bar.getByRole('button', { name: '删除', exact: true })).toBeDisabled()
  await bar.getByRole('button', { name: '解锁', exact: true }).click()

  // 隐藏：线不画了；显示：回来。
  await bar.getByRole('button', { name: '隐藏', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await bar.getByRole('button', { name: '显示', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(0)

  await bar.getByRole('button', { name: '删除', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await expect(editBar(page)).toHaveCount(0)
})

test('chart-drawing-edit-bar-drag', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const grip = page.locator('.kc-edit-grip')
  const before = (await editBar(page).boundingBox())!
  const handle = (await grip.boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 - 120, handle.y + handle.height / 2 + 90, { steps: 6 })
  await page.mouse.up()
  const after = (await editBar(page).boundingBox())!
  expect(Math.round(before.x - after.x)).toBe(120)
  expect(Math.round(after.y - before.y)).toBe(90)

  // 位置记在偏好里，换一条线选中，编辑条还在拖到的地方。
  await plotClick(page, 560, 330)
  await expect(editBar(page)).toHaveCount(0)
  await drawTrendLine(page)
  const again = (await editBar(page).boundingBox())!
  expect(Math.round(again.x)).toBe(Math.round(after.x))
  expect(Math.round(again.y)).toBe(Math.round(after.y))
})

test('chart-drawing-edit-bar-template', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const bar = editBar(page)

  // 把线改成红色，存成模板「红线」；再改成绿色；套用模板，线回到红色。
  await bar.getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await bar.getByRole('button', { name: '模板', exact: true }).click()
  await page.getByRole('menuitem', { name: '保存绘图模板…', exact: true }).click()
  await page.getByRole('textbox', { name: '模板名字' }).fill('红线')
  await page.getByRole('button', { name: '保存', exact: true }).click()

  await bar.getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#089981', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)

  await bar.getByRole('button', { name: '模板', exact: true }).click()
  await page.getByRole('menuitem', { name: '红线', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)

  // 恢复默认模板：回到出厂的蓝。
  await bar.getByRole('button', { name: '模板', exact: true }).click()
  await page.getByRole('menuitem', { name: '恢复默认模板', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)
})
