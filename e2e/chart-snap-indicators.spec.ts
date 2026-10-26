// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import type { Drawing } from '@katanaview/chart'
import { near, scan, steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 吸附到指标（#691，对齐表 3.105；照 TradingView 磁吸菜单里的 Snap to indicators）：图上加一条均线、磁吸开着，
// 从绘图栏的磁吸菜单打开「吸附到指标」，在均线旁边（不正好在线上）点下水平线：落点的价格就是那根上的均线值，
// 画出来的线也在均线的 y 上。关掉再点同一处，就不吸到均线。

const BLUE = near('#2962ff', true)

/** 点的位置离均线有多远（CSS 像素）：在这个距离内吸附才算数，又不会碰巧正好点在线上。 */
const OFFSET = 6

type Spot = { x: number; y: number; ma: number; maY: number; room: number; ohlc: number[] }

async function openWithMa(page: Page) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { showDrawingRail: true, magnet: 'weak', timeframe: 'M1' },
    layers: [{ id: 'sma', ref: 'sma', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 60, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await steady(page)
}

/**
 * 可见范围里挑一根：均线有值，开高低收离点的位置都至少远 OFFSET + 8 像素（所以吸上的只能是均线）。
 * 点在均线上方或下方 OFFSET 像素，往离开高低收远的那边偏。坐标是 .kc-live-chart 里的 CSS 像素。
 */
async function pickSpot(page: Page): Promise<Spot> {
  const spot = await page.evaluate((offset) => {
    const chart = window.panelHarness.chart()!
    const top = chart.panes()[0].top
    const bars = chart.mainSeries().bars()
    const ma = chart.studyData().find((study) => study.id === 'sma')!.plots[0].values
    const range = chart.visibleLogicalRange()!
    let best: { x: number; y: number; ma: number; maY: number; room: number; ohlc: number[] } | null = null
    for (let index = Math.ceil(range.from) + 2; index <= Math.min(bars.length - 2, Math.floor(range.to) - 2); index++) {
      const value = ma[index]
      if (value == null) continue
      const maY = chart.priceToCoordinate(value)
      if (maY === null) continue
      const bar = bars[index]
      const ohlcY = [bar.open, bar.high, bar.low, bar.close].map((price) => chart.priceToCoordinate(price)!)
      for (const sign of [-1, 1]) {
        const y = maY + sign * offset
        const room = Math.min(...ohlcY.map((at) => Math.abs(at - y)))
        if (y < 20 || y > chart.panes()[0].height - 20) continue
        if (!best || room > best.room) {
          const ohlc = [bar.open, bar.high, bar.low, bar.close]
          best = { x: chart.logicalToCoordinate(index), y: y + top, ma: value, maY: maY + top, room, ohlc }
        }
      }
    }
    return best
  }, OFFSET)
  expect(spot, '可见范围里要有一根均线离开高低收够远').not.toBeNull()
  expect(spot!.room).toBeGreaterThan(OFFSET + 8)
  return spot!
}

async function snapItem(page: Page) {
  await page.locator('.kc-drawing-rail button[aria-label^="磁吸："]').click()
  const item = page.getByRole('menuitemcheckbox', { name: '吸附到指标' })
  await expect(item).toBeVisible()
  return item
}

/** 拿起水平线（Alt+H），在 spot 处点一下；返回新落下的那条线。 */
async function placeLine(page: Page, spot: Spot): Promise<Drawing> {
  const before = await lastDrawings(page)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+KeyH')
  await expect(page.locator('.kc-chart-armed')).toContainText('水平线')
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + spot.x, box.y + spot.y)
  await steady(page)
  const after = await lastDrawings(page)
  expect(after.length).toBe(before.length + 1)
  return after.find((drawing) => !before.some((old) => old.id === drawing.id))!
}

/** 面板最后一次经 ctx.dispatch 存下的绘图（界面与 window.katana 共用的同一条路）。 */
const lastDrawings = (page: Page) =>
  page.evaluate((): Drawing[] => {
    let last: readonly Drawing[] = []
    for (const action of window.panelHarness.actions) if (action.type === 'drawings') last = action.drawings
    return [...last]
  })

test('chart-snap-indicators', async ({ page }) => {
  await openWithMa(page)
  const spot = await pickSpot(page)

  // 磁吸菜单里的开关，默认关；点开走面板的设置动作。
  const off = await snapItem(page)
  await expect(off).toHaveAttribute('aria-checked', 'false')
  await off.click()
  await steady(page)
  const sets = await page.evaluate(() =>
    window.panelHarness.actions.filter((action) => action.type === 'set' && action.key === 'snapToIndicators'),
  )
  expect(sets).toEqual([{ type: 'set', key: 'snapToIndicators', value: true }])

  // 开着：落点的价格就是那根上的均线值，画出来的蓝线在均线的 y 上（不在点下去的 y 上）。
  const snapped = await placeLine(page, spot)
  expect(snapped.kind).toBe('horizontal-line')
  expect(snapped.points[0].price).toBe(spot.ma)
  const band = {
    x0: 0,
    y0: Math.round(Math.min(spot.y, spot.maY)) - 12,
    x1: 500,
    y1: Math.round(Math.max(spot.y, spot.maY)) + 12,
  }
  const line = await scan(page, 0, band, BLUE)
  expect(line.x1 - line.x0).toBeGreaterThan(400)
  expect(Math.abs((line.y0 + line.y1) / 2 - spot.maY)).toBeLessThan(2)
  // 删掉它，免得下一条跟它的像素混在一起。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
  expect((await scan(page, 0, band, BLUE)).hits).toBe(0)

  // 关掉再点同一处：不吸到均线。开高低收都离得比弱磁吸的够得着的距离（50px）远时落在点下去的地方，不然吸到最近的开高低收。
  const on = await snapItem(page)
  await expect(on).toHaveAttribute('aria-checked', 'true')
  await on.click()
  await steady(page)
  const free = await placeLine(page, spot)
  const price = free.points[0].price
  expect(price).not.toBe(spot.ma)
  const [freeY, top] = await page.evaluate(
    (at) => [window.panelHarness.chart()!.priceToCoordinate(at)!, window.panelHarness.chart()!.panes()[0].top],
    price,
  )
  if (spot.room >= 50) expect(Math.abs(freeY + top - spot.y)).toBeLessThan(1.5)
  else expect(spot.ohlc).toContain(price)
  expect(Math.abs(freeY + top - spot.maY)).toBeGreaterThan(OFFSET - 1.5)
  const freeLine = await scan(page, 0, { ...band, y0: 0, y1: 400 }, BLUE)
  expect(Math.abs((freeLine.y0 + freeLine.y1) / 2 - (freeY + top))).toBeLessThan(2)
})
