// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady } from './chart-pixels'

// 框选画图（#693，照 TradingView），连同多选批量改样式与中键删画图：画两条趋势线，Ctrl 拖框把两条都框住，编辑条照样出现，
// 从它改颜色两条一起变；鼠标中键点一条，它从画布上和面板存下的绘图里都没了，另一条还在。
// 绘图默认是 TradingView 出厂的蓝（#2962ff），改成调色板的基色红（#F23645）；K 线、网格、坐标轴都不是这两个颜色。

const BLUE = near('#2962ff', true)
const RED = near('#f23645', true)
const whole = { x0: 0, y0: 0, x1: 640, y1: 400 }
// 两条线：(150,250) → (450,120)、(150,320) → (450,200)，各取中点附近一小块数像素（坐标从图表左上角算，左边有绘图栏）。
const UPPER = { x0: 290, y0: 170, x1: 310, y1: 200 }
const LOWER = { x0: 290, y0: 245, x1: 310, y1: 275 }

const editBar = (page: Page) => page.getByRole('toolbar', { name: '绘图编辑条' })

/** 面板经 controller.panelAction 存下的这个品种的绘图（最后一次 drawings 动作）。 */
const saved = (page: Page) =>
  page.evaluate(() => {
    const last = window.panelHarness.actions.filter((action) => action.type === 'drawings').at(-1)
    return (last && 'drawings' in last ? last.drawings : []) as unknown as { id: string; style: { color?: string } }[]
  })

async function plotPoint(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  return { x: box.x + x, y: box.y + y }
}

async function plotClick(page: Page, x: number, y: number) {
  const at = await plotPoint(page, x, y)
  await page.mouse.click(at.x, at.y)
  await steady(page)
}

async function drawTrendLine(page: Page, from: [number, number], to: [number, number]) {
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await plotClick(page, ...from)
  await plotClick(page, ...to)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

async function twoLines(page: Page) {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page, [150, 250], [450, 120])
  await drawTrendLine(page, [150, 320], [450, 200])
  // 点空白处取消选中，编辑条收起。
  await plotClick(page, 100, 300)
  await expect(editBar(page)).toHaveCount(0)
  expect((await scan(page, 0, UPPER, BLUE)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, LOWER, BLUE)).hits).toBeGreaterThan(0)
  expect(await saved(page)).toHaveLength(2)
}

/** 按住 Ctrl 从 (x0,y0) 拖到 (x1,y1) 框选。 */
async function boxSelect(page: Page, x0: number, y0: number, x1: number, y1: number) {
  const from = await plotPoint(page, x0, y0)
  const to = await plotPoint(page, x1, y1)
  await page.locator('.kc-chart-plot').focus()
  await page.mouse.move(from.x, from.y)
  await page.keyboard.down('Control')
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Control')
  await steady(page)
}

test('chart-drawing-multi-select-edit-bar-color', async ({ page }) => {
  await twoLines(page)

  // Ctrl 拖框把两条都框住：编辑条出现（多选时没有模板和设置）。
  await boxSelect(page, 120, 90, 480, 335)
  await expect(editBar(page)).toBeVisible()
  await expect(editBar(page).getByRole('button', { name: '设置', exact: true })).toHaveCount(0)

  // 从编辑条挑红色：两条线都整条变红，画布上不剩蓝色。
  await editBar(page).getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, UPPER, RED)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, LOWER, RED)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  // 存下的两条也都是红的（改动经 panelAction 存进工作区）。
  expect((await saved(page)).map((d) => d.style.color?.toLowerCase())).toEqual(['#f23645', '#f23645'])
})

test('chart-drawing-multi-select-edit-bar-width', async ({ page }) => {
  await twoLines(page)
  const thinUpper = (await scan(page, 0, UPPER, BLUE)).hits
  const thinLower = (await scan(page, 0, LOWER, BLUE)).hits

  // 框选两条后从编辑条换成 4px：两条都变粗（各数各的）。
  await boxSelect(page, 120, 90, 480, 335)
  await editBar(page).getByRole('button', { name: '线宽', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '4px', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, UPPER, BLUE)).hits).toBeGreaterThan(thinUpper * 1.5)
  expect((await scan(page, 0, LOWER, BLUE)).hits).toBeGreaterThan(thinLower * 1.5)
  await expect(editBar(page).getByRole('button', { name: '线宽', exact: true })).toContainText('4px')
})

test('chart-drawing-middle-click-delete', async ({ page }) => {
  await twoLines(page)
  const before = await saved(page)

  // 鼠标中键点上面那条的中点：它没了，下面那条还在。
  const at = await plotPoint(page, 300, 185)
  await page.mouse.move(at.x - 20, at.y + 15)
  await page.mouse.move(at.x, at.y, { steps: 4 })
  await steady(page)
  await page.mouse.click(at.x, at.y, { button: 'middle' })
  await steady(page)
  expect((await scan(page, 0, UPPER, BLUE)).hits).toBe(0)
  expect((await scan(page, 0, LOWER, BLUE)).hits).toBeGreaterThan(0)
  const after = await saved(page)
  expect(after).toHaveLength(1)
  expect(after[0].id).toBe(before[1].id)

  // 中键点在浮在图上的编辑条上：不删压在它下面的画图（只认点在画布上的中键）。事件直接发在编辑条上，坐标给下面那条的中点，
  // 这样不管编辑条实际停在哪，按坐标做命中测试都会命中那条线。
  await plotClick(page, 300, 260)
  await expect(editBar(page)).toBeVisible()
  const lower = await plotPoint(page, 300, 260)
  await editBar(page).evaluate((bar, point) => {
    bar.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, clientX: point.x, clientY: point.y }))
  }, lower)
  await steady(page)
  expect(await saved(page)).toHaveLength(1)

  // 中键点在空白处什么也不删。
  await plotClick(page, 100, 300)
  const empty = await plotPoint(page, 100, 300)
  await page.mouse.click(empty.x, empty.y, { button: 'middle' })
  await steady(page)
  expect(await saved(page)).toHaveLength(1)
  expect((await scan(page, 0, LOWER, BLUE)).hits).toBeGreaterThan(0)
})
