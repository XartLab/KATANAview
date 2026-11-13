// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { stable } from './settle'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 图表导航（#835）：Page Up / Page Down 翻一屏、滚轮模式（缩放 / 平移 / 两轴同缩）、右键拖动平移。
// 断言的是用户看到的结果：可见的逻辑范围与价格范围在操作后怎么变；右键拖过之后不弹右键菜单。不含截图。
// 导航按钮（缩放、左右滚、重置）与窗格按钮的用户可见结果在 chart-buttons.spec.ts。

test.use({ viewport: { width: 760, height: 480 } })

async function openChart(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 360,
    settings: { timeframe: 'M5', ...settings },
    time: FIXED_TIME + 210_000,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 60, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

const range = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const logical = chart.visibleLogicalRange()!
    const price = chart.visiblePriceRange()!
    return { from: logical.from, to: logical.to, low: price.low, high: price.high }
  })

/** 图（引擎画布）绘图区正中的屏幕坐标。 */
const center = (page: Page) =>
  page.evaluate(() => {
    const rect = window.panelHarness.chart()!.element.querySelectorAll('canvas')[1].getBoundingClientRect()
    return { x: rect.left + rect.width / 2 - 30, y: rect.top + rect.height / 2 }
  })

/** 补间走完。 */
const rest = (page: Page) =>
  stable(page, () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      return [chart.visibleLogicalRange(), chart.visiblePriceRange()]
    }),
  )

test('Page Up / Page Down 翻一屏：可见范围往更早 / 更新的方向挪将近一屏宽，宽度不变', async ({ page }) => {
  await openChart(page)
  await page.locator('.kc-chart-plot').focus()
  const start = await range(page)
  const width = start.to - start.from
  await page.keyboard.press('PageUp')
  await rest(page)
  const back = await range(page)
  expect(back.to - back.from).toBeCloseTo(width, 1)
  expect(start.from - back.from).toBeGreaterThan(width * 0.8)
  expect(start.from - back.from).toBeLessThan(width * 1.05)
  await page.keyboard.press('PageDown')
  await rest(page)
  const forth = await range(page)
  expect(forth.from).toBeCloseTo(start.from, 0)
})

test('滚轮模式「平移」：滚轮平移不缩放，按住 Ctrl 才缩放；默认「缩放」下滚轮缩放', async ({ page }) => {
  await openChart(page, { wheelMode: 'scroll' })
  const at = await center(page)
  await page.mouse.move(at.x, at.y)
  const start = await range(page)
  await page.mouse.wheel(0, -500)
  await rest(page)
  const panned = await range(page)
  expect(panned.to - panned.from).toBeCloseTo(start.to - start.from, 1)
  expect(Math.abs(panned.from - start.from)).toBeGreaterThan(1)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -500)
  await page.keyboard.up('Control')
  await rest(page)
  const zoomed = await range(page)
  expect(zoomed.to - zoomed.from).toBeLessThan((panned.to - panned.from) * 0.95)

  await page.evaluate(() => window.panelHarness.settings({ wheelMode: 'zoom' }))
  await page.mouse.move(at.x, at.y)
  const before = await range(page)
  await page.mouse.wheel(0, -500)
  await rest(page)
  const after = await range(page)
  expect(after.to - after.from).toBeLessThan((before.to - before.from) * 0.95)
})

test('滚轮模式「两轴同缩」：放大时间轴的同时价格范围也收窄、价格轴转手动；「缩放」模式价格轴仍是自动', async ({
  page,
}) => {
  await openChart(page, { wheelMode: 'zoomXY' })
  const at = await center(page)
  await page.mouse.move(at.x, at.y)
  const start = await range(page)
  await page.mouse.wheel(0, -500)
  await rest(page)
  const both = await range(page)
  expect(both.to - both.from).toBeLessThan(start.to - start.from)
  expect(both.high - both.low).toBeLessThan((start.high - start.low) * 0.97)
  expect(await page.evaluate(() => window.panelHarness.chart()!.autoScale())).toBe(false)

  await page.evaluate(() => window.panelHarness.settings({ wheelMode: 'zoom' }))
  // 设置改完要等面板重绘、把选项交给引擎（这一步把设置里的「自动缩放：关」也带过去）再重置视图，
  // 不然重置会被随后才落地的旧选项盖回手动（#1850）。
  await page.evaluate(() => window.panelHarness.settle())
  await page.evaluate(() => window.panelHarness.chart()!.resetView())
  await rest(page)
  const base = await range(page)
  await page.mouse.move(at.x, at.y)
  await page.mouse.wheel(0, -500)
  await rest(page)
  const timeOnly = await range(page)
  expect(timeOnly.to - timeOnly.from).toBeLessThan(base.to - base.from)
  expect(await page.evaluate(() => window.panelHarness.chart()!.autoScale())).toBe(true)
})

test('右键拖动平移：右键拖着图左右走，松手不弹右键菜单；右键单击仍弹菜单', async ({ page }) => {
  await openChart(page)
  const at = await center(page)
  const start = await range(page)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(at.x + 80, at.y, { steps: 8 })
  await page.mouse.move(at.x + 160, at.y, { steps: 8 })
  await page.mouse.up({ button: 'right' })
  await rest(page)
  const moved = await range(page)
  // 往右拖，看到更早的柱。
  expect(start.from - moved.from).toBeGreaterThan(3)
  await expect(page.getByRole('menu')).toHaveCount(0)

  await page.mouse.click(at.x, at.y, { button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
})
