// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady, type Box, type Match } from './chart-pixels'

// 斐波那契工具（#683）：从绘图栏「斐波那契」组拿起工具，在图上按点数单击画出来，再到算得出的位置上数层级线、圆、弧的像素。
// 颜色是 TradingView 出厂的层级色（packages/chart/src/drawings/specs.ts），画在主层画布上；K 线、网格、坐标轴都不是这些颜色。
// 只数不透明、跟层级色相差 ≤ 8 的像素：层级之间的底色是 20% 的半透明填充，抗锯齿的边也不算，所以算出来的位置上没有线，就数不到。
// 时间类（时间周期、趋势时间）的竖线按 K 线序号落：落点直接点在第 i 根 K 线上，期望的 x 由图表接口的 logicalToCoordinate 算。

const GRAY = near('#808080', true)
const RED = near('#f23645', true)
const GREEN = near('#4caf50', true)
const MINTY = near('#089981', true)
const SKY = near('#00bcd4', true)
const BLUE = near('#2962ff', true)
const DEEP_PURPLE = near('#673ab7', true)
const LEVEL_COLORS = [GRAY, RED, GREEN, MINTY, SKY, BLUE, DEEP_PURPLE]

async function openFibChart(page: Page) {
  await openChart(page, { showDrawingRail: true, magnet: 'off' })
}

/** 从绘图栏的斐波那契组挑工具（菜单随之收起）。 */
async function pick(page: Page, tool: string) {
  await page.getByRole('button', { name: /^斐波那契：/ }).hover()
  await page.getByRole('menuitem', { name: new RegExp(`^${tool}(\\s|$)`) }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
}

/**
 * 依次单击这些点（CSS 像素，相对图表）；画完工具自己放下。落点在时间上吸到整根 K 线（照 TradingView），所以先把 x 挪到最近那根的中线上，
 * 返回实际的落点，期望的几何从它算。画完 Esc 取消选中（锚点不画），鼠标移出图表（不留十字线与悬停）。
 */
async function place(page: Page, points: { x: number; y: number }[]) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const placed: { x: number; y: number }[] = []
  for (const point of points) {
    const x = await page.evaluate((x) => {
      const chart = window.panelHarness.chart()!
      return chart.logicalToCoordinate(Math.round(chart.coordinateToLogical(x)))
    }, point.x)
    placed.push({ x, y: point.y })
    await page.mouse.click(box.x + x, box.y + point.y)
    await steady(page)
  }
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await page.mouse.move(box.x + box.width + 40, box.y + box.height + 40)
  await steady(page)
  return placed
}

/** 第 i 根 K 线（逻辑序号）的 x，和视野里第一根整 K 线、柱距。 */
const barX = (page: Page, index: number) =>
  page.evaluate((i) => window.panelHarness.chart()!.logicalToCoordinate(i), index)
const firstBar = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const range = chart.visibleLogicalRange()!
    return { from: Math.ceil(range.from), spacing: chart.logicalToCoordinate(1) - chart.logicalToCoordinate(0) }
  })

const around = (x: number, y: number, r = 2): Box => ({ x0: x - r, y0: y - r, x1: x + r + 1, y1: y + r + 1 })
const hits = async (page: Page, box: Box, match: Match) => (await scan(page, 0, box, match)).hits
const anyLevel = async (page: Page, box: Box) => {
  let total = 0
  for (const color of LEVEL_COLORS) total += await hits(page, box, color)
  return total
}

test('chart-fib-time-zone', async ({ page }) => {
  await openFibChart(page)
  // 两锚相隔 2 根：竖线落在第 i0 + 2 × (0, 1, 2, 3, 5, 8, 13, …) 根上。0 档灰，其余蓝。
  const { from, spacing } = await firstBar(page)
  const i0 = from + 3
  expect(spacing * 2 * 21, '视野要放得下前 8 档').toBeLessThan(500)
  await pick(page, '斐波那契时间周期')
  await place(page, [
    { x: await barX(page, i0), y: 200 },
    { x: await barX(page, i0 + 2), y: 160 },
  ])
  const band = (x: number): Box => ({ x0: x - 1, y0: 60, x1: x + 2, y1: 140 })
  expect(await hits(page, band(await barX(page, i0)), GRAY)).toBeGreaterThan(20)
  for (const fib of [1, 2, 3, 5, 8, 13, 21]) {
    const x = await barX(page, i0 + 2 * fib)
    expect(await hits(page, band(x), BLUE), `第 ${fib} 档（第 ${i0 + 2 * fib} 根）`).toBeGreaterThan(20)
  }
  // 不是斐波那契数的位置（4、7 个柱距）上没有竖线。
  for (const gap of [4, 7]) {
    const x = await barX(page, i0 + 2 * gap)
    expect(await hits(page, { x0: x - 2, y0: 60, x1: x + 3, y1: 140 }, BLUE), `第 ${gap} 个柱距`).toBe(0)
  }
})

test('chart-fib-trend-based-time', async ({ page }) => {
  await openFibChart(page)
  // p0 → p1 相隔 10 根，p2 在 p0 后 6 根：竖线在 bar(p2) + round(系数 × 10)。
  // 1 档（第 +10 根）薄荷绿，2 档（+20）蓝，3 档（+30）深紫；+8 根上没有档位。
  const { from, spacing } = await firstBar(page)
  const i0 = from + 3
  expect(spacing * 36, '视野要放得下 3 档').toBeLessThan(520)
  await pick(page, '趋势斐波那契时间')
  await place(page, [
    { x: await barX(page, i0), y: 260 },
    { x: await barX(page, i0 + 10), y: 120 },
    { x: await barX(page, i0 + 6), y: 220 },
  ])
  const i2 = i0 + 6
  const band = (x: number): Box => ({ x0: x - 1, y0: 20, x1: x + 2, y1: 100 })
  expect(await hits(page, band(await barX(page, i2 + 10)), MINTY)).toBeGreaterThan(20)
  expect(await hits(page, band(await barX(page, i2 + 20)), BLUE)).toBeGreaterThan(20)
  expect(await hits(page, band(await barX(page, i2 + 30)), DEEP_PURPLE)).toBeGreaterThan(20)
  const gap = await barX(page, i2 + 8)
  expect(await anyLevel(page, { x0: gap - 2, y0: 20, x1: gap + 3, y1: 100 })).toBe(0)
})

test('chart-fib-channel', async ({ page }) => {
  await openFibChart(page)
  // 水平的基线 p0p1 在 y = 300，p2 在 p0 正上方 100px：每档线在 y = 300 − 100 × 系数。
  await pick(page, '斐波那契通道')
  await place(page, [
    { x: 150, y: 300 },
    { x: 420, y: 300 },
    { x: 150, y: 200 },
  ])
  const mid = (y: number): Box => ({ x0: 260, y0: y - 2, x1: 320, y1: y + 3 })
  expect(await hits(page, mid(250), GREEN)).toBeGreaterThan(40) // 0.5
  expect(await hits(page, mid(238.2), MINTY)).toBeGreaterThan(40) // 0.618
  expect(await hits(page, mid(200), GRAY)).toBeGreaterThan(40) // 1
  expect(await hits(page, mid(138.2), BLUE)).toBeGreaterThan(40) // 1.618
  // 0.236（y 276.4）与 0.382（261.8）之间没有线。
  expect(await anyLevel(page, { x0: 260, y0: 266, x1: 320, y1: 272 })).toBe(0)
})

test('chart-fib-circles', async ({ page }) => {
  await openFibChart(page)
  // p0、p1 是外接框的对角：圆心在两点中间，半宽 |dx| / 2、半高 |dy| / 2，每档在 x = 圆心 + 半宽 × 系数 处过水平中线。
  await pick(page, '斐波那契圆')
  const [p0, p1] = await place(page, [
    { x: 150, y: 300 },
    { x: 350, y: 150 },
  ])
  const cx = (p0.x + p1.x) / 2
  const cy = (p0.y + p1.y) / 2
  const hx = Math.abs(p1.x - p0.x) / 2
  const hy = Math.abs(p1.y - p0.y) / 2
  expect(await hits(page, around(cx + hx * 0.5, cy), MINTY)).toBeGreaterThan(0)
  expect(await hits(page, around(cx + hx * 0.618, cy), GREEN)).toBeGreaterThan(0)
  expect(await hits(page, around(cx + hx * 1.618, cy), BLUE)).toBeGreaterThan(0)
  expect(await hits(page, around(cx - hx * 1.618, cy), BLUE)).toBeGreaterThan(0)
  expect(await hits(page, around(cx, cy - hy * 1.618), BLUE)).toBeGreaterThan(0) // 1.618 的上沿
  // 0.786 与 1 之间没有圆。
  const gap = cx + hx * 0.89
  expect(await anyLevel(page, { x0: gap - 3, y0: cy - 5, x1: gap + 4, y1: cy + 5 })).toBe(0)
})

test('chart-fib-spiral', async ({ page }) => {
  await openFibChart(page)
  // p0、p1 同一高度，p1 在右：半径每四分之一圈长一个斐波那契数（单位 |p0p1| / 5），顺时针（屏幕上先向下转）。
  // 五个四分之一圈在 p0 正下方 8 个单位，六个在 p0 左边 13 个单位；p0 下方 4 个单位没有螺旋经过。
  await pick(page, '斐波那契螺旋')
  const [p0, p1] = await place(page, [
    { x: 250, y: 200 },
    { x: 300, y: 200 },
  ])
  const unit = (p1.x - p0.x) / 5
  expect(await hits(page, around(p0.x, p0.y + 8 * unit), SKY)).toBeGreaterThan(0)
  expect(await hits(page, around(p0.x - 13 * unit, p0.y), SKY)).toBeGreaterThan(0)
  // p0→p1 的连线向右延长到边。
  expect(await hits(page, { x0: 400, y0: p0.y - 2, x1: 500, y1: p0.y + 3 }, SKY)).toBeGreaterThan(60)
  expect(await hits(page, around(p0.x, p0.y + 4 * unit, 3), SKY)).toBe(0)
})

test('chart-fib-speed-resistance-arcs', async ({ page }) => {
  await openFibChart(page)
  // p1 在 p0 正下方 100px：以 p0 为心、半径 100 × 系数的下半圆，两端在 p0 那一高度、x = p0 ± 半径。
  await pick(page, '斐波那契速度阻力弧')
  const [p0] = await place(page, [
    { x: 250, y: 150 },
    { x: 250, y: 250 },
  ])
  const side = (x: number): Box => ({ x0: x - 2, y0: p0.y + 2, x1: x + 3, y1: p0.y + 10 })
  expect(await hits(page, side(p0.x + 50), MINTY)).toBeGreaterThan(0) // 0.5 右端
  expect(await hits(page, side(p0.x - 50), MINTY)).toBeGreaterThan(0) // 0.5 左端
  expect(await hits(page, side(p0.x + 100), GRAY)).toBeGreaterThan(0) // 1
  expect(await hits(page, side(p0.x + 161.8), BLUE)).toBeGreaterThan(0) // 1.618
  // 弧朝 p1 一侧（下方）：上半边没有弧。
  expect(await anyLevel(page, { x0: p0.x + 40, y0: p0.y - 30, x1: p0.x + 60, y1: p0.y - 4 })).toBe(0)
})

test('chart-fib-wedge', async ({ page }) => {
  await openFibChart(page)
  // 顶点 p0，p1 在右边同一高度，p2 在正上方：右上的四分之一圆，每档弧半径 |p0p1| × 系数，从 (p0 + 半径, p0.y) 起竖直向上。
  await pick(page, '斐波那契楔形')
  const [p0, p1] = await place(page, [
    { x: 150, y: 300 },
    { x: 400, y: 300 },
    { x: 150, y: 100 },
  ])
  const len = p1.x - p0.x
  const start = (r: number): Box => ({ x0: p0.x + r - 2, y0: p0.y - 12, x1: p0.x + r + 3, y1: p0.y - 4 })
  expect(await hits(page, start(len * 0.236), RED)).toBeGreaterThan(0)
  expect(await hits(page, start(len * 0.5), GREEN)).toBeGreaterThan(0)
  expect(await hits(page, start(len * 0.618), MINTY)).toBeGreaterThan(0)
  // 弧的另一端在 p0 正上方（p2 那条边上）。
  const top = p0.y - len * 0.5
  expect(await hits(page, { x0: p0.x + 2, y0: top - 2, x1: p0.x + 10, y1: top + 3 }, GREEN)).toBeGreaterThan(0)
  // 0.382 与 0.5 之间没有弧。
  expect(await anyLevel(page, start(len * 0.44))).toBe(0)
})
