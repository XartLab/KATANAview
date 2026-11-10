// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openChart, steady } from './chart-pixels'
import { menuSettled } from './menu-settled'

// 测量（#687，对齐表 3.63、3.64、3.102、6.64）：价格范围、日期范围画出来后图上的读数跟两点对得上；按住 Shift 点两下量一段，
// 读数出来但不存进图形，再点一下收掉；框选放大拖一个框，可见范围缩到框的左右两边。
// 图上的字是画布画的：页面起来前把 fillText 包一层，记下画过的字（只读，不改画法）。

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const texts = new Set<string>()
    ;(window as unknown as { drawnTexts: Set<string> }).drawnTexts = texts
    const fill = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      texts.add(String(text))
      return fill.call(this, text, ...rest)
    }
  })
})

/** 清掉记下的字，等画面稳下来，返回这之后画过的字。 */
async function drawn(page: Page) {
  await page.evaluate(() => (window as unknown as { drawnTexts: Set<string> }).drawnTexts.clear())
  await page.evaluate(() => window.panelHarness.chart()!.scrollBars(0))
  await steady(page)
  return page.evaluate(() => [...(window as unknown as { drawnTexts: Set<string> }).drawnTexts])
}

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

async function pick(page: Page, tool: string) {
  await page.getByRole('button', { name: /^测量与标尺：/ }).hover()
  // 菜单放完入场动画再点（menu-settled.ts 写了为什么）
  await menuSettled(page.getByRole('menu', { name: '测量与标尺' }))
  await page.getByRole('menuitem', { name: tool, exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** 存进工作区的图形（面板最后一次存的那份）。 */
/** 存下的唯一一个两点图形。 */
const savedTwoPoint = async (page: Page) => {
  const [range] = await saved(page)
  const [from, to] = range?.points ?? []
  if (!range || !from || !to) throw new Error('no two-point drawing saved')
  return { kind: range.kind, from, to }
}

const saved = (page: Page) =>
  page.evaluate(() => {
    const last = window.panelHarness.actions.filter((action) => action.type === 'drawings').at(-1)
    return last && 'drawings' in last ? last.drawings : []
  })

test('chart-measure-price-range', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await pick(page, '价格范围')
  await plotClick(page, 150, 260)
  await plotClick(page, 400, 90)
  const range = await savedTwoPoint(page)
  expect(range.kind).toBe('price-range')
  const change = range.to.price - range.from.price
  // 读数第一行是价差（按品种的小数位，SIM1 是 1 位）、百分比与跳数；从低往高画，价差是正的
  expect(change).toBeGreaterThan(0)
  const expected = `${change.toFixed(1)} (`
  expect((await drawn(page)).some((text) => text.startsWith(expected))).toBe(true)
})

test('chart-measure-date-range', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await pick(page, '日期范围')
  await plotClick(page, 150, 200)
  await plotClick(page, 400, 200)
  const range = await savedTwoPoint(page)
  expect(range.kind).toBe('date-range')
  const bars = await page.evaluate(
    ([from, to]) => {
      const all = window.panelHarness.chart()!.mainSeries().bars()
      // 图形的时间是秒，K 线是毫秒
      return all.findIndex((bar) => bar.time === to * 1000) - all.findIndex((bar) => bar.time === from * 1000)
    },
    [range.from.time, range.to.time] as [number, number],
  )
  expect(bars).toBeGreaterThan(10)
  expect((await drawn(page)).some((text) => text.startsWith(`${bars} bars`))).toBe(true)
})

test('chart-measure-shift-click', async ({ page }) => {
  await openChart(page)
  const before = await drawn(page)
  expect(before.some((text) => / bars/.test(text))).toBe(false)
  await page.keyboard.down('Shift')
  await plotClick(page, 150, 260)
  await page.keyboard.up('Shift')
  await plotClick(page, 400, 90)
  // 读数：价差一行、根数与时长一行
  const shown = await drawn(page)
  expect(shown.some((text) => / bars, /.test(text))).toBe(true)
  expect(shown.some((text) => /^-?\d+\.\d \(-?[\d.]+%\)/.test(text))).toBe(true)
  // 量出来的不存进图形
  expect((await saved(page)).length).toBe(0)
  // 再点一下收掉
  await plotClick(page, 300, 200)
  expect((await drawn(page)).some((text) => / bars, /.test(text))).toBe(false)
})

test('chart-measure-zoom-in', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const range = () => page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!)
  const before = await range()
  const expected = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return { from: chart.coordinateToLogical(200), to: chart.coordinateToLogical(350) }
  })
  await pick(page, '框选放大')
  await expect(page.locator('.kc-chart-armed')).toContainText('按住拖一个框放大')
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + 200, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(box.x + 350, box.y + 220, { steps: 8 })
  await page.mouse.up()
  await steady(page)
  const after = await range()
  // 可见范围换成框的左右两边，放大一次工具就放下
  expect(after.to - after.from).toBeLessThan((before.to - before.from) / 2)
  expect(after.from).toBeCloseTo(expected.from, 0)
  expect(after.to).toBeCloseTo(expected.to, 0)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
})
