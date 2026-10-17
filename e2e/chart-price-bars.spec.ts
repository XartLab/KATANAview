// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import type { Bar } from '@katanaview/chart'
import { SIM1, expectPanel, openPanel } from './support'

// 价格型柱（#212）：Line break、Kagi、Point & figure。模拟行情时间固定在 03:00 UTC，今天的柱从 0 点起建三个小时的逐笔。
// 断言两层：建出来的柱满足各自的规则（逐根查），以及画布上用户看到的形状——方块、粗细线、X / O 字母（读画布的像素）。

async function openBars(page: Page, settings: Record<string, unknown>, height = 360) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 3, undefined, {
    timeout: 20_000,
  })
  await frames(page)
}

const frames = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })

type Shape = { type: string; bars: readonly Bar[] }
const shape = (page: Page): Promise<Shape> =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return { type: chart.options().seriesType, bars: chart.mainSeries().bars() }
  })

/**
 * 在画布（整张图的截图）上取一点周围 radius 个像素内有没有「涨色偏绿 / 跌色偏红」的像素；tone 1 找涨色、-1 找跌色。
 * 坐标是 CSS 像素（相对图表左上角）。这里读的是用户看到的像素，不是元素在不在。
 */
declare global {
  interface Window {
    pixelsAt: (points: { x: number; y: number; tone: 1 | -1; radius?: number }[]) => boolean[]
    /** 以 (x, y) 为中心、半径 reach 的横条里，涨 / 跌色连成一段的最长长度（CSS 像素）。 */
    runAt: (x: number, y: number, tone: 1 | -1, reach: number) => number
  }
}
async function installPixelReaders(page: Page) {
  await page.evaluate(() => {
    const canvas = () => {
      const chart = window.panelHarness.chart()!
      const shot = chart.screenshot()
      return { ctx: shot.getContext('2d')!, scale: shot.width / chart.element.clientWidth }
    }
    const toned = (r: number, g: number, b: number, tone: number) =>
      tone > 0 ? g - r > 60 && g - b > 20 : r - g > 60 && r - b > 60
    window.pixelsAt = (points) => {
      const { ctx, scale } = canvas()
      return points.map(({ x, y, tone, radius = 0 }) => {
        const size = 2 * Math.ceil(radius * scale) + 1
        const data = ctx.getImageData(
          Math.round(x * scale) - Math.ceil(radius * scale),
          Math.round(y * scale) - Math.ceil(radius * scale),
          size,
          size,
        ).data
        for (let at = 0; at < data.length; at += 4) if (toned(data[at], data[at + 1], data[at + 2], tone)) return true
        return false
      })
    }
    window.runAt = (x, y, tone, reach) => {
      const { ctx, scale } = canvas()
      const from = Math.round((x - reach) * scale)
      const data = ctx.getImageData(from, Math.round(y * scale), Math.round(2 * reach * scale), 1).data
      let best = 0
      let run = 0
      for (let at = 0; at < data.length; at += 4) {
        run = toned(data[at], data[at + 1], data[at + 2], tone) ? run + 1 : 0
        best = Math.max(best, run)
      }
      return best / scale
    }
  })
}

/** 看得见的那几根的序号（整根都在价格窗格里的；留出边距免得碰到轴、图例、成交量柱）。 */
const visible = (page: Page, margin = 6) =>
  page.evaluate((edge) => {
    const chart = window.panelHarness.chart()!
    const range = chart.visibleLogicalRange()!
    const bars = chart.mainSeries().bars()
    const height = chart.element.clientHeight
    const out: { index: number; x: number; top: number; bottom: number }[] = []
    for (
      let index = Math.max(0, Math.ceil(range.from) + 1);
      index <= Math.min(bars.length - 1, Math.floor(range.to) - 1);
      index++
    ) {
      const top = chart.priceToCoordinate(bars[index].high)!
      const bottom = chart.priceToCoordinate(bars[index].low)!
      // 下面 25% 是成交量柱的地盘，上面留出图例。
      if (top < 40 || bottom > height * 0.7 || bottom - top < edge) continue
      out.push({ index, x: chart.logicalToCoordinate(index)!, top, bottom })
    }
    return out
  }, margin)

test('chart-line-break-bars', async ({ page }) => {
  // Line break 3 线、5 分钟时间柱：每根线的收盘价都越过前三根线的高（低），新线从上一根的实体边起；画成不带影线、紧挨着的方块。
  await openBars(page, { barType: 'linebreak', barSize: 3, lineBreakMinutes: 5 })
  const { type, bars } = await shape(page)
  expect(type).toBe('lineBreak')
  expect(bars.length).toBeGreaterThan(5)
  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i]
    const recent = bars.slice(Math.max(0, i - 3), i)
    const high = Math.max(...recent.map((line) => Math.max(line.open, line.close)))
    const low = Math.min(...recent.map((line) => Math.min(line.open, line.close)))
    const previous = bars[i - 1]
    if (bar.close > bar.open) {
      expect(bar.close).toBeGreaterThan(high)
      expect(bar.open).toBeCloseTo(Math.max(previous.open, previous.close), 6)
    } else {
      expect(bar.close).toBeLessThan(low)
      expect(bar.open).toBeCloseTo(Math.min(previous.open, previous.close), 6)
    }
    expect([bar.high, bar.low]).toEqual([Math.max(bar.open, bar.close), Math.min(bar.open, bar.close)])
  }
  await installPixelReaders(page)
  const seen = await visible(page, 6)
  expect(seen.length).toBeGreaterThan(4)
  // 方块：中心是方向色；左右各 3px 处（柱距 8 的方块宽 7，蜡烛实体只有 4.6）也是方向色。
  const spots = seen.flatMap(({ index, x, top, bottom }) => {
    const tone = bars[index].close > bars[index].open ? (1 as const) : (-1 as const)
    const y = (top + bottom) / 2
    return [0, -3, 3].map((dx) => ({ x: x + dx, y, tone }))
  })
  expect((await page.evaluate((points) => window.pixelsAt(points), spots)).every(Boolean)).toBe(true)
  await expect(page.locator('.kc-legend').first()).toContainText('Line break 3/5m')
  await expectPanel(page, 'chart-line-break.png')
})

test('chart-kagi-bars', async ({ page }) => {
  // Kagi 反转量 300（30.0）：每条线接着上一条的极值、方向交替、至少走了一个反转量；
  // 粗（阳）细（阴）按突破前肩 / 前腰分、不按方向：往上过前肩的那个价位起变粗，往下破前腰的那个价位起变细，颜色跟阴阳；换方向处有一条水平线接过去。
  await openBars(page, { barType: 'kagi', barSize: 300 })
  const { type, bars } = await shape(page)
  expect(type).toBe('kagi')
  expect(bars.length).toBeGreaterThan(20)
  // 另算一遍阴阳当对照：第一条按方向定；之后上涨线在未变阳时收盘价过前肩（上一条上涨线的顶）就从肩的价位起变阳，下跌线反之。
  let yang = bars[0].close > bars[0].open
  let shoulder: number | null = null
  let waist: number | null = null
  const expected = bars.map((bar, i) => {
    if (i > 0) {
      expect(bar.open).toBeCloseTo(bars[i - 1].close, 6)
      expect(bar.close > bar.open).toBe(bars[i - 1].close < bars[i - 1].open)
    }
    expect(Math.abs(bar.close - bar.open)).toBeGreaterThanOrEqual(30 - 1e-6)
    const up = bar.close > bar.open
    const start = yang
    let turn: number | null = null
    if (up && !yang && shoulder !== null && bar.close > shoulder) [yang, turn] = [true, shoulder]
    else if (!up && yang && waist !== null && bar.close < waist) [yang, turn] = [false, waist]
    if (up) shoulder = bar.close
    else waist = bar.close
    return { start, end: yang, turn }
  })
  // 一条线的极值就是它的收：上涨线的收是下一个肩。上面的 shoulder / waist 在这条线之后才更新，所以比较时用的是前一个肩 / 腰。
  bars.forEach((bar, i) => {
    expect(bar.yang).toBe(expected[i].end)
    if (expected[i].turn === null) expect(bar.turn).toBeUndefined()
    else expect(bar.turn).toBeCloseTo(expected[i].turn!, 6)
  })
  expect(expected.some((item) => item.turn !== null)).toBe(true)
  expect(expected.some((item) => item.turn === null && item.end)).toBe(true)
  expect(expected.some((item) => !item.end)).toBe(true)

  await installPixelReaders(page)
  const seen = await visible(page, 12)
  expect(seen.length).toBeGreaterThan(8)
  // 每条看得见的线在每一段中间量线宽（CSS 像素）：阳 3、阴 1（1.75 倍屏上取整成 5 与 2 个物理像素，约 2.9 与 1.1）。
  const segments = await page.evaluate(
    (list) => {
      const chart = window.panelHarness.chart()!
      const out: { index: number; thick: boolean; run: number; height: number }[] = []
      for (const { index, x, bar } of list) {
        const first = bar.turn === undefined ? bar.yang! : !bar.yang
        const y = (price: number) => chart.priceToCoordinate(price)!
        const parts: [number, number, boolean][] =
          bar.turn === undefined
            ? [[bar.open, bar.close, first]]
            : [
                [bar.open, bar.turn, first],
                [bar.turn, bar.close, bar.yang!],
              ]
        for (const [from, to, thick] of parts) {
          const mid = (y(from) + y(to)) / 2
          out.push({ index, thick, run: window.runAt(x, mid, thick ? 1 : -1, 3), height: Math.abs(y(from) - y(to)) })
        }
      }
      return out
    },
    seen.map(({ index, x }) => ({ index, x, bar: bars[index] })),
  )
  const long = segments.filter((item) => item.height >= 6)
  for (const { thick, run } of long) {
    if (thick) {
      expect(run).toBeGreaterThan(2.5)
      expect(run).toBeLessThan(3.3)
    } else {
      expect(run).toBeGreaterThan(0.8)
      expect(run).toBeLessThan(1.5)
    }
  }
  expect(long.some((item) => item.thick)).toBe(true)
  expect(long.some((item) => !item.thick)).toBe(true)
  // 看得见的线里有换粗细的：它在肩 / 腰价位上下两段的线宽不一样。
  const turned = seen.filter(({ index }) => bars[index].turn !== undefined)
  expect(turned.length).toBeGreaterThan(0)
  const widths = segments.filter((item) => turned.some((bar) => bar.index === item.index) && item.height >= 6)
  for (const { index } of turned) {
    const parts = widths.filter((item) => item.index === index)
    if (parts.length === 2) expect(Math.abs(parts[0].run - parts[1].run)).toBeGreaterThan(1.2)
  }
  expect(widths.length).toBeGreaterThan(1)
  // 水平连线：两条线的中点（柱距 8，往左 4px）在换方向的价上，颜色是后一条线起点那一段的阴阳。
  const joins = await page.evaluate(
    (list) => list.map(({ x, y, tone }) => window.pixelsAt([{ x: x - 4, y, tone, radius: 0.6 }])[0]),
    await Promise.all(
      seen
        .filter((item) => item.index > 0)
        .map(async (item) => ({
          x: item.x,
          y: await page.evaluate(
            (price) => window.panelHarness.chart()!.priceToCoordinate(price)!,
            bars[item.index].open,
          ),
          tone: expected[item.index].start ? (1 as const) : (-1 as const),
        })),
    ),
  )
  expect(joins.length).toBeGreaterThan(5)
  expect(joins.every(Boolean)).toBe(true)
  await expect(page.locator('.kc-legend').first()).toContainText('Kagi 300')
  await expectPanel(page, 'chart-kagi.png')
})

test('chart-point-figure-bars', async ({ page }) => {
  // P&F 格子 500（50.0）、3 格反转：一列一根柱，X 列与 O 列交替，上下沿落在格线上，换列的那一列至少 3 格；
  // 涨的列每格画一个 X（涨色，中心是两笔交叉线的交点），跌的列每格画一个 O（跌色，中心是空的、圈在外面）。
  await openBars(page, { barType: 'pnf', barSize: 500, pnfReversal: 3 }, 520)
  const { type, bars } = await shape(page)
  expect(type).toBe('pointFigure')
  // 初始列距放宽到 24：相邻两列的字母不挤在一起（默认的 8 比一个字母还窄）。
  const spacing = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return chart.logicalToCoordinate(1)! - chart.logicalToCoordinate(0)!
  })
  expect(spacing).toBeGreaterThanOrEqual(20)
  expect(bars.length).toBeGreaterThan(20)
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]
    expect(bar.box).toBeCloseTo(50, 6)
    const boxes = (bar.high - bar.low) / 50
    expect(Math.abs(boxes - Math.round(boxes))).toBeLessThan(1e-6)
    expect(Math.abs(bar.low / 50 - Math.round(bar.low / 50))).toBeLessThan(1e-6)
    expect(Math.round(boxes)).toBeGreaterThanOrEqual(i === 0 ? 2 : 3)
    if (i > 0) expect(bar.close > bar.open).toBe(bars[i - 1].close < bars[i - 1].open)
  }
  await installPixelReaders(page)
  const seen = await visible(page, 20)
  expect(seen.length).toBeGreaterThan(8)
  // 每列取最下面一格的中心。格高在 8px 以上：X 的中心与斜角是涨色；O 的中心不是跌色，圈上（右边半个字母宽，字母宽取格高与列距里小的减 1）是。
  const cells = await page.evaluate((list) => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    return list.map(({ index, x }) => {
      const bar = bars[index]
      return {
        up: bar.close > bar.open,
        x,
        y: chart.priceToCoordinate(bar.low + 25)!,
        height: chart.priceToCoordinate(bar.low)! - chart.priceToCoordinate(bar.low + 50)!,
      }
    })
  }, seen)
  const crosses = cells.filter((cell) => cell.up)
  const rings = cells.filter((cell) => !cell.up)
  expect(crosses.length).toBeGreaterThan(2)
  expect(rings.length).toBeGreaterThan(2)
  expect(cells.every((cell) => cell.height >= 8)).toBe(true)
  const read = (points: { x: number; y: number; tone: 1 | -1; radius?: number }[]) =>
    page.evaluate((list) => window.pixelsAt(list), points)
  expect(await read(crosses.map((cell) => ({ x: cell.x, y: cell.y, tone: 1 as const, radius: 0.6 })))).toEqual(
    crosses.map(() => true),
  )
  expect(await read(crosses.map((cell) => ({ x: cell.x + 2, y: cell.y - 2, tone: 1 as const, radius: 0.6 })))).toEqual(
    crosses.map(() => true),
  )
  expect(await read(rings.map((cell) => ({ x: cell.x, y: cell.y, tone: -1 as const, radius: 0.6 })))).toEqual(
    rings.map(() => false),
  )
  expect(
    await read(
      rings.map((cell) => ({
        x: cell.x + (Math.min(cell.height, spacing) - 1) / 2,
        y: cell.y,
        tone: -1 as const,
        radius: 1,
      })),
    ),
  ).toEqual(rings.map(() => true))
  await expect(page.locator('.kc-legend').first()).toContainText('P&F 500/3')
  await expectPanel(page, 'chart-point-figure.png')
})

test('chart-price-bars-switch', async ({ page }) => {
  // 从时间柱的蜡烛切到 Kagi（走面板设置，跟周期面板选一行是同一条路），再切回：图型跟着柱类型换，不留着上一种的画法。
  await openBars(page, { barType: 'time', timeframe: 'M5' })
  expect((await shape(page)).type).toBe('candles')
  await page.evaluate(() => window.panelHarness.settings({ barType: 'kagi', barSize: 300 } as never))
  await page.waitForFunction(() => window.panelHarness.chart()?.options().seriesType === 'kagi', undefined, {
    timeout: 20_000,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 20)
  await page.evaluate(() => window.panelHarness.settings({ barType: 'time' } as never))
  await page.waitForFunction(() => window.panelHarness.chart()?.options().seriesType === 'candles')
})
