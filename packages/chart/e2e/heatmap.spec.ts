import { expect, test, type Page } from '@playwright/test'
import { paletteColor } from '../src/model/heat-color'
import { BACKGROUND, STOPS } from './harness/heatmap-scene'
import './support'

// 热力图 GPU 层（three.js，WebGL2 后端）：喂已知的挂单量，读像素核对颜色映射、底色与气泡。
// 坐标：画面 400 × 300，每秒 10 像素，每档 30 像素；档 L 的中间在 y = 300 − (L − 95.5) × 30。

const rowY = (level: number) => 300 - (level - 95.5) * 30
const hex = (color: string) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))

async function draw(page: Page, patch: Record<string, unknown> = {}) {
  await page.goto('/heatmap.html')
  await page.evaluate(async (json) => { await window.heat.draw(JSON.parse(json)) }, JSON.stringify(patch))
}

const pixel = (page: Page, x: number, y: number, panel: 0 | 1 = 0) => page.evaluate(([x, y, panel]) => window.heat.pixel(x, y, panel as 0 | 1), [x, y, panel])

function near(actual: number[], expected: readonly number[], tolerance = 3) {
  expect(actual.slice(0, 3).map((value, index) => Math.abs(value - expected[index])).every((diff) => diff <= tolerance), `${actual} ≈ ${expected}`).toBe(true)
}

test('颜色映射：到上限取最热端，中间按比例，低于下限与没挂单的画底色，没写过的列露出底色', async ({ page }) => {
  await draw(page)
  near(await pixel(page, 100, rowY(100)), hex('#a30700'))
  near(await pixel(page, 100, rowY(101)), paletteColor(STOPS, (50 - 20) / (100 - 20)))
  near(await pixel(page, 100, rowY(99)), hex(BACKGROUND))
  near(await pixel(page, 100, rowY(97)), hex(BACKGROUND))
  near(await pixel(page, 350, rowY(100)), hex(BACKGROUND))
})

test('调上下限只改映射：上限放大到 200 时，挂 100 的那一档不再是最热端', async ({ page }) => {
  await draw(page, { upper: 200 })
  near(await pixel(page, 100, rowY(100)), paletteColor(STOPS, (100 - 20) / (200 - 20)))
})

test('气泡：Pie 填色，卖出占一半时上半红、下半绿；关掉气泡就没有', async ({ page }) => {
  await draw(page)
  const [top, bottom] = [await pixel(page, 200, rowY(103) - 10), await pixel(page, 200, rowY(103) + 10)]
  expect(top[0]).toBeGreaterThan(top[1])
  expect(bottom[1]).toBeGreaterThan(bottom[0])
  await page.evaluate(async () => { await window.heat.draw({ bubbles: [] }) })
  near(await pixel(page, 200, rowY(103) - 10), hex(BACKGROUND))
})

test('关掉热力（不交格子）就只剩底色', async ({ page }) => {
  await draw(page, { grids: [] })
  near(await pixel(page, 100, rowY(100)), hex(BACKGROUND))
})

test('两块面板共用一个 GPU 舞台：每层画完拷进自己的画布，后画的那层不改先画的', async ({ page }) => {
  // 第二块 200 × 150：同一段时间与档位，每档 15 像素、每秒 5 像素。
  const second = (level: number) => 150 - (level - 95.5) * 15
  await page.goto('/heatmap.html')
  await page.evaluate(async () => { await window.heat.drawBoth({}, { grids: [] }) })
  near(await pixel(page, 100, rowY(100)), hex('#a30700'))
  near(await pixel(page, 50, second(100), 1), hex(BACKGROUND))
  await page.evaluate(async () => { await window.heat.drawBoth({ grids: [] }, {}) })
  near(await pixel(page, 100, rowY(100)), hex(BACKGROUND))
  near(await pixel(page, 50, second(100), 1), hex('#a30700'))
})
