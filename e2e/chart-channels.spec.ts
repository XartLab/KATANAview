// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady, type Match } from './chart-pixels'

// 通道（#681，对齐表第 3 节 3.18–3.20）：从绘图栏拿起回归趋势、平顶 / 平底、不相交通道，在图上落点画出来。
// 看用户看到的：竖着切一刀，切到的通道线是几条、线与线之间有没有填充；回归趋势拖动锚点换区间后，线换了位置。
// 颜色是 TradingView 出厂样式（specs.ts）：回归的上下轨 #2962ff、中线 #f23645 虚线；平顶 / 平底 #ff9800；不相交通道 #089981。

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

async function draw(page: Page, tool: string, points: { x: number; y: number }[]) {
  await openChart(page, { showDrawingRail: true })
  await page.getByRole('button', { name: /^线条 · 通道：/ }).hover()
  await page.getByRole('menuitem', { name: tool, exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  for (const point of points) await plotClick(page, point.x, point.y)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

/** x 这一列上符合颜色的像素连成的段（每段是一条线），返回各段的中心 y（CSS 像素）。 */
async function runs(page: Page, x: number, match: Match) {
  const ys: number[] = []
  for (let y = 0; y < 360; y++) {
    if ((await scan(page, 0, { x0: x, y0: y, x1: x + 1, y1: y + 1 }, match)).hits > 0) ys.push(y)
  }
  const out: number[][] = []
  for (const y of ys) {
    const last = out.at(-1)
    if (last && y - last.at(-1)! <= 2) last.push(y)
    else out.push([y])
  }
  return out.map((run) => (run[0] + run.at(-1)!) / 2)
}

/** 主层画布上这一块的像素（RGBA 摊平）。 */
const pixels = (page: Page, box: { x0: number; y0: number; x1: number; y1: number }) =>
  page.evaluate((box) => {
    const el = document.querySelector<HTMLCanvasElement>('.kc-live-chart canvas')!
    const scale = el.width / el.getBoundingClientRect().width
    const [x, y] = [Math.round(box.x0 * scale), Math.round(box.y0 * scale)]
    const [w, h] = [Math.round((box.x1 - box.x0) * scale), Math.round((box.y1 - box.y0) * scale)]
    return [...el.getContext('2d')!.getImageData(x, y, w, h).data]
  }, box)

/** 画好的通道：x 这一列切到两条线，两线之间（填充）跟删掉通道之后不一样。 */
async function expectChannel(page: Page, x: number, line: Match) {
  const lines = await runs(page, x, line)
  expect(lines).toHaveLength(2)
  const between = { x0: x - 4, y0: lines[0] + 4, x1: x + 4, y1: lines[1] - 4 }
  const drawn = await pixels(page, between)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
  expect(await runs(page, x, line)).toHaveLength(0)
  expect(await pixels(page, between)).not.toEqual(drawn)
}

test('chart-channel-flat-top-bottom', async ({ page }) => {
  await draw(page, '平顶 / 平底', [
    { x: 150, y: 260 },
    { x: 450, y: 180 },
    { x: 450, y: 100 },
  ])
  await expectChannel(page, 300, near('#ff9800', true))
})

test('chart-channel-disjoint', async ({ page }) => {
  await draw(page, '不相交通道', [
    { x: 150, y: 260 },
    { x: 450, y: 180 },
    { x: 450, y: 80 },
  ])
  await expectChannel(page, 300, near('#089981', true))
})

test('chart-channel-regression-trend', async ({ page }) => {
  await draw(page, '回归趋势', [
    { x: 150, y: 200 },
    { x: 400, y: 200 },
  ])
  const blue = near('#2962ff', true)
  const before = await runs(page, 300, blue)
  // 上下两条轨；两轨之间是中线与两块半透明填充，跟删掉之后的同一段比，像素不一样
  expect(before).toHaveLength(2)
  const between = { x0: 296, y0: before[0] + 4, x1: 304, y1: before[1] - 4 }
  const drawn = await pixels(page, between)

  // 新画的回归趋势是选中的：右边的锚点在中线的末端（两轨正中），拖着它往右挪，拟合区间变了，线跟着变
  const rail = await scan(page, 0, { x0: 300, y0: before[1] - 40, x1: 600, y1: before[1] + 40 }, blue)
  const [top, bottom] = await runs(page, Math.floor(rail.x1) - 1, blue)
  const canvas = (await page.locator('.kc-live-chart canvas').first().boundingBox())!
  const anchor = { x: canvas.x + rail.x1 - 1, y: canvas.y + (top + bottom) / 2 }
  await page.mouse.move(anchor.x, anchor.y)
  await page.mouse.down()
  await page.mouse.move(anchor.x + 150, anchor.y, { steps: 10 })
  await page.mouse.up()
  await steady(page)
  const after = await runs(page, 300, blue)
  expect(after).toHaveLength(2)
  expect(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1])).toBeGreaterThan(4)
  // 右端跟着锚点到了新位置（锚点只能落在有柱的地方，最右到最后一根）
  expect((await scan(page, 0, { x0: 300, y0: 0, x1: 640, y1: 360 }, blue)).x1).toBeGreaterThan(rail.x1 + 40)

  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
  expect(await runs(page, 300, blue)).toHaveLength(0)
  expect(await pixels(page, between)).not.toEqual(drawn)
})
