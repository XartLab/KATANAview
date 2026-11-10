// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import {
  CYANISH,
  MAGENTA,
  change,
  count,
  expectSame,
  frames,
  matches,
  openChart,
  options,
  remember,
  scan,
} from './chart-pixels'
import { SIM1, openPanel } from './support'

// 图表设置（一）（#869）：线类图透明度与基线图颜色、渐变背景、K 线着色方式、读数颜色、网格线型与步长、坐标轴背景与边框、美国线、
// 成交量颜色、图例齿轮。每一项断言用户看得到的：画布上的像素（颜色、线的粗细与虚实、线的位置）、图例文字的颜色、点一下后出现的设置栏；
// 改回默认后画面跟原来逐像素一样的那几条在 chart-style-colors.spec.ts 里已有同样做法，这里的默认值由 defaults 一条钉死。
// 模拟行情，时间固定在 03:00 UTC；背景 #141311，涨 #5bd36b、跌 #ff5a5a。

test.describe.configure({ timeout: 90_000 })

const BACKGROUND = [20, 19, 17]

/** 主层画布上 (x, y)（CSS 像素）那一个设备像素的 [r, g, b, a]。 */
function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ({ x, y }) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
      const dpr = el.width / el.getBoundingClientRect().width
      return Array.from(el.getContext('2d')!.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data)
    },
    { x, y },
  )
}

const near = (actual: number[], expected: number[], tolerance: number) =>
  expected.every((value, channel) => Math.abs(actual[channel] - value) <= tolerance)

/** 最新一根的横坐标（它右边是空白，没有 K 线）、主图的高。 */
const geometry = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const main = chart.panes()[0]
    return { blank: chart.timeToCoordinate(bars[bars.length - 1].time)! + 24, main: main.top + main.height }
  })

/** 可见的、横坐标在 [from, to] 里的几根 K 线：位置（CSS 像素）与开高低收的纵坐标。 */
const visibleBars = (page: Page, from = 12, to = 540) =>
  page.evaluate(
    ({ from, to }) => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const out: {
        index: number
        x: number
        open: number
        high: number
        low: number
        close: number
        yo: number
        yh: number
        yl: number
        yc: number
      }[] = []
      bars.forEach((bar, index) => {
        const x = chart.timeToCoordinate(bar.time)
        if (x === null || x < from || x > to) return
        out.push({
          index,
          x,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          yo: chart.priceToCoordinate(bar.open)!,
          yh: chart.priceToCoordinate(bar.high)!,
          yl: chart.priceToCoordinate(bar.low)!,
          yc: chart.priceToCoordinate(bar.close)!,
        })
      })
      return out
    },
    { from, to },
  )

test('chart-settings-defaults-unchanged', async ({ page }) => {
  // 默认设置下引擎拿到的这几项跟加这些设置之前一样：新加的选项在默认下都是「跟以前一样」的值。
  await openChart(page, {})
  const now = await options(page)
  expect(now).toMatchObject({
    lineOpacity: 1,
    candleDirection: 'openClose',
    gridStyle: 'solid',
    gridStep: null,
    gridBars: null,
    axisBorders: true,
    ohlcBars: { width: null, openTick: true, closeTick: true },
  })
  expect(now.colors).toMatchObject({
    backgroundEnd: null,
    axisBackground: null,
    baselineUp: null,
    baselineDown: null,
    doji: null,
    volumeUp: 'rgba(91,211,107,0.28)',
    volumeDown: 'rgba(255,90,90,0.28)',
  })
})

// —— 默认画面像素不变：改了再改回，画面跟最初逐像素一样 ——

test('chart-settings-revert-restores-pixels-candles', async ({ page }) => {
  await openChart(page, { grid: 'both', symbolLabel: [], maxima: 'off' })
  await remember(page, 'default')
  await change(page, {
    backgroundMode: 'gradient',
    backgroundEnd: '#401818',
    gridStyle: 'dotted',
    gridStep: 20,
    gridBars: 7,
    candleDirection: 'prevClose',
    axisBackground: '#0000ff',
    axisBorders: false,
    volumeUpColor: '#00ccff',
    volumeDownColor: '#ff00ff',
    ohlcColor: '#ffcc00',
  })
  expect(await matchesDefault(page)).toBe(false)
  await change(page, {
    backgroundMode: 'solid',
    backgroundEnd: '',
    gridStyle: 'solid',
    gridStep: 0,
    gridBars: 0,
    candleDirection: 'openClose',
    axisBackground: '',
    axisBorders: true,
    volumeUpColor: '',
    volumeDownColor: '',
    ohlcColor: '',
  })
  await expectSame(page, 'default')
})

test('chart-settings-revert-restores-pixels-ohlc-bars', async ({ page }) => {
  await openChart(page, { chartType: 'bars', maxima: 'off' })
  await remember(page, 'default')
  await change(page, {
    barsWidth: 4,
    barsOpenTick: false,
    barsCloseTick: false,
    barsDoji: '#ff00ff',
    candleDirection: 'prevClose',
  })
  expect(await matchesDefault(page)).toBe(false)
  await change(page, {
    barsWidth: 1,
    barsOpenTick: true,
    barsCloseTick: true,
    barsDoji: '',
    candleDirection: 'openClose',
  })
  await expectSame(page, 'default')
})

test('chart-settings-revert-restores-pixels-line', async ({ page }) => {
  await openChart(page, { chartType: 'line', maxima: 'off' })
  await page.evaluate(() => window.panelHarness.chart()!.applyOptions({ lastPrice: { pulse: false } }))
  await frames(page)
  await remember(page, 'default')
  await change(page, { lineChartOpacity: 30 })
  expect(await matchesDefault(page)).toBe(false)
  await change(page, { lineChartOpacity: 100 })
  await expectSame(page, 'default', [0])
})

const matchesDefault = (page: Page) => matches(page, 'default', [0])

// —— TradingView 4.2：线类图透明度、基线图颜色 ——

test('chart-settings-line-opacity-and-baseline-colors', async ({ page }) => {
  await openChart(page, { chartType: 'line', maxima: 'off', lineChartColor: '#ff0000' })
  await page.evaluate(() => window.panelHarness.chart()!.applyOptions({ lastPrice: { pulse: false } }))
  await frames(page)
  // 线上一点：不透明时是纯红，50% 时是红压在背景上（红通道约 137），0% 时线不见了。
  const sample = async () => {
    const at = await page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const bar = bars[bars.length - 20]
      return { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.close)! }
    })
    let strongest = [0, 0, 0, 0]
    for (let dy = -3; dy <= 3; dy++) {
      const value = await pixel(page, at.x, at.y + dy)
      if (value[0] > strongest[0]) strongest = value
    }
    return strongest
  }
  expect((await sample())[0]).toBeGreaterThan(240)
  await change(page, { lineChartOpacity: 50 })
  expect((await options(page)).lineOpacity).toBe(0.5)
  const half = (await sample())[0]
  expect(half).toBeGreaterThan(120)
  expect(half).toBeLessThan(150)
  await change(page, { lineChartOpacity: 0 })
  expect((await sample())[0]).toBeLessThan(40)
  // 基线图：上涨线色、下跌线色各管零线的一边（线与面积），留空跟涨跌色。
  await change(page, { chartType: 'baseline', lineChartOpacity: 100 })
  expect(await count(page, 0, null, CYANISH)).toBe(0)
  expect(await count(page, 0, null, MAGENTA)).toBe(0)
  await change(page, { baselineUpColor: '#00ccff', baselineDownColor: '#ff00ff' })
  expect((await options(page)).colors).toMatchObject({ baselineUp: '#00ccff', baselineDown: '#ff00ff' })
  const half2 = (await page.evaluate(() => window.panelHarness.chart()!.panes()[0].height)) / 2
  const above = { x0: 0, y0: 0, x1: 9999, y1: half2 - 2 }
  const below = { x0: 0, y0: half2 + 2, x1: 9999, y1: half2 * 2 }
  expect(await count(page, 0, above, CYANISH)).toBeGreaterThan(50)
  expect(await count(page, 0, above, MAGENTA)).toBe(0)
  expect(await count(page, 0, below, MAGENTA)).toBeGreaterThan(50)
  expect(await count(page, 0, below, CYANISH)).toBe(0)
})

// —— TradingView 4.30：渐变背景（顺带 ATAS 2.92 的坐标轴背景） ——

test('chart-settings-gradient-background-and-axis-background', async ({ page }) => {
  await openChart(page, { maxima: 'off', symbolLabel: [] })
  const { blank, main } = await geometry(page)
  const total = (await scan(page, 0, null, { rule: 'faint' })).total
  // 纯色：上下一样。
  expect(near(await pixel(page, blank, 3), BACKGROUND, 2)).toBe(true)
  expect(near(await pixel(page, blank, main - 4), BACKGROUND, 2)).toBe(true)
  // 渐变：上端 #102030，下端 #c04040，中间在两者之间；坐标轴底色跟着渐变。
  await change(page, { backgroundMode: 'gradient', background: '#102030', backgroundEnd: '#c04040' })
  expect((await options(page)).colors).toMatchObject({ background: '#102030', backgroundEnd: '#c04040' })
  const top = await pixel(page, blank, 3)
  const bottom = await pixel(page, blank, main - 4)
  const middle = await pixel(page, blank, main / 2)
  expect(near(top, [16, 32, 48], 6)).toBe(true)
  expect(bottom[0]).toBeGreaterThan(top[0] + 120)
  expect(near(bottom, [192, 64, 64], 24)).toBe(true)
  expect(middle[0]).toBeGreaterThan(top[0] + 40)
  expect(middle[0]).toBeLessThan(bottom[0] - 20)
  const axisTop = await pixel(page, total - 8, 3)
  const axisBottom = await pixel(page, total - 8, main - 4)
  expect(near(axisTop, top, 4)).toBe(true)
  expect(near(axisBottom, bottom, 4)).toBe(true)
  // 单独设了坐标轴背景：价格轴、时间轴是它，图里仍是渐变。
  await change(page, { axisBackground: '#0000ff' })
  expect((await options(page)).colors.axisBackground).toBe('#0000ff')
  expect(near(await pixel(page, total - 8, 3), [0, 0, 255], 3)).toBe(true)
  expect(near(await pixel(page, total - 8, main - 4), [0, 0, 255], 3)).toBe(true)
  expect(near(await pixel(page, blank, main - 4), bottom, 4)).toBe(true)
  // 选回纯色：背景是上端的颜色，上下一样。
  await change(page, { backgroundMode: 'solid', axisBackground: '' })
  expect(near(await pixel(page, blank, main - 4), [16, 32, 48], 2)).toBe(true)
  expect(near(await pixel(page, blank, 3), [16, 32, 48], 2)).toBe(true)
})

// —— ATAS 2.8：K 线着色方式 ——

test('chart-settings-candle-direction', async ({ page }) => {
  await openChart(page, { maxima: 'off' })
  // 造一根「收盘比开盘算涨、收盘比上一根收盘算跌」的 K 线：开盘压到收盘下面 30 像素，上一根的收盘抬到收盘上面 30 像素；
  // 另造一根反过来的（开盘抬高、上一根收盘压低）。实体够高，取实体正中那个像素。
  const picked = await visibleBars(page, 60, 500)
  const [first, second] = [picked[Math.floor(picked.length / 3)], picked[Math.floor((picked.length * 2) / 3)]]
  await page.evaluate(
    ({ first, second }) => {
      const chart = window.panelHarness.chart()!
      const series = chart.mainSeries()
      const bars = series.bars().map((bar) => ({ ...bar }))
      const shift = (price: number, pixels: number) =>
        chart.coordinateToPrice(chart.priceToCoordinate(price)! - pixels)!
      for (const [bar, sign] of [
        [first, 1],
        [second, -1],
      ] as const) {
        const at = bars[bar.index]
        at.open = shift(at.close, -30 * sign)
        at.high = Math.max(at.open, at.close, at.high)
        at.low = Math.min(at.open, at.close, at.low)
        bars[bar.index - 1].close = shift(at.close, 30 * sign)
      }
      series.setData(bars)
    },
    { first, second },
  )
  await change(page, {})
  const UP = [91, 211, 107]
  const DOWN = [255, 90, 90]
  const body = async (index: number) => {
    const at = await page.evaluate((index) => {
      const chart = window.panelHarness.chart()!
      const bar = chart.mainSeries().bars()[index]
      const previous = chart.mainSeries().bars()[index - 1]
      return {
        x: chart.timeToCoordinate(bar.time)!,
        y: chart.priceToCoordinate((bar.open + bar.close) / 2)!,
        byOpen: bar.close >= bar.open,
        byPrevious: bar.close >= previous.close,
      }
    }, index)
    return { ...at, color: await pixel(page, at.x, at.y) }
  }
  for (const bar of [first, second]) {
    const now = await body(bar.index)
    expect(now.byOpen).not.toBe(now.byPrevious)
    expect(near(now.color, now.byOpen ? UP : DOWN, 6)).toBe(true)
  }
  await change(page, { candleDirection: 'prevClose' })
  expect((await options(page)).candleDirection).toBe('prevClose')
  for (const bar of [first, second]) {
    const now = await body(bar.index)
    expect(near(now.color, now.byPrevious ? UP : DOWN, 6)).toBe(true)
  }
  await change(page, { candleDirection: 'openClose' })
  for (const bar of [first, second]) {
    const now = await body(bar.index)
    expect(near(now.color, now.byOpen ? UP : DOWN, 6)).toBe(true)
  }
})

// —— ATAS 2.88：开高低收读数颜色 ——

test('chart-settings-ohlc-color', async ({ page }) => {
  await openChart(page, {})
  const ink = () =>
    page.evaluate(() => getComputedStyle(document.querySelector('.kc-legend-kv.is-value')!).color.replace(/\s/g, ''))
  expect(await ink()).toBe('rgb(237,230,214)')
  await change(page, { ohlcColor: '#ff00ff' })
  expect(await ink()).toBe('rgb(255,0,255)')
  await change(page, { ohlcColor: '' })
  expect(await ink()).toBe('rgb(237,230,214)')
})

// —— ATAS 2.91：网格线型、横线步长、竖线间隔 ——

/** 设备像素的一行 / 一列里符合红色（网格色 #ff0000）的像素。 */
function redRun(page: Page, axis: 'row' | 'column', at: number, from: number, length: number): Promise<number> {
  return page.evaluate(
    ({ axis, at, from, length }) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
      const dpr = el.width / el.getBoundingClientRect().width
      const [x, y, w, h] =
        axis === 'row'
          ? [Math.round(from * dpr), Math.round(at * dpr) - 1, Math.round(length * dpr), 3]
          : [Math.round(at * dpr), Math.round(from * dpr), 1, Math.round(length * dpr)]
      const data = el.getContext('2d')!.getImageData(x, y, w, h).data
      // 一行里取三行中红得最多的那行。
      let best = 0
      const rows = axis === 'row' ? 3 : 1
      const width = axis === 'row' ? w : 1
      const height = axis === 'row' ? 1 : h
      for (let row = 0; row < rows; row++) {
        let on = 0
        for (let step = 0; step < Math.max(width, height); step++) {
          const index = axis === 'row' ? (row * w + step) * 4 : step * 4
          if (data[index] > 200 && data[index + 1] < 60 && data[index + 2] < 60) on++
        }
        best = Math.max(best, on / Math.max(width, height))
      }
      return best
    },
    { axis, at, from, length },
  )
}

/** 主层画布一列上（主图范围里）网格线（纯红）的位置，CSS 像素。 */
function gridRows(page: Page, x: number): Promise<number[]> {
  return page.evaluate((x) => {
    const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
    const dpr = el.width / el.getBoundingClientRect().width
    const main = window.panelHarness.chart()!.panes()[0]
    const rows = Math.floor((main.top + main.height) * dpr)
    const column = el.getContext('2d')!.getImageData(Math.round(x * dpr), 0, 1, rows).data
    const out: number[] = []
    for (let row = 0; row < rows; row++) if (column[row * 4] > 200 && column[row * 4 + 1] < 60) out.push(row / dpr)
    return out
  }, x)
}

/** 主层画布一行上（整行）网格线（纯红）的位置，CSS 像素。 */
function gridColumns(page: Page, y: number): Promise<number[]> {
  return page.evaluate((y) => {
    const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
    const dpr = el.width / el.getBoundingClientRect().width
    const row = el.getContext('2d')!.getImageData(0, Math.round(y * dpr), el.width, 1).data
    const out: number[] = []
    for (let column = 0; column < el.width; column++)
      if (row[column * 4] > 200 && row[column * 4 + 1] < 60 && row[column * 4 + 2] < 60) out.push(column / dpr)
    return out
  }, y)
}

test('chart-settings-grid-style-and-step', async ({ page }) => {
  await openChart(page, { grid: 'horizontal', gridColor: '#ff0000', gridOpacity: 100, symbolLabel: [], maxima: 'off' })
  const { blank } = await geometry(page)
  const rows = await gridRows(page, blank)
  expect(rows.length).toBeGreaterThanOrEqual(3)
  const y = Math.round(rows[1])
  // 线型：实线连续、虚线 2 + 3 约 0.4、点线 1 + 2 约 1/3（右边空白里 24 个 CSS 像素）。
  expect(await redRun(page, 'row', y, blank - 20, 24)).toBeGreaterThan(0.9)
  await change(page, { gridStyle: 'dashed' })
  expect((await options(page)).gridStyle).toBe('dashed')
  const dashed = await redRun(page, 'row', y, blank - 20, 24)
  expect(dashed).toBeGreaterThan(0.25)
  expect(dashed).toBeLessThan(0.55)
  await change(page, { gridStyle: 'dotted' })
  const dotted = await redRun(page, 'row', y, blank - 20, 24)
  expect(dotted).toBeGreaterThan(0.15)
  expect(dotted).toBeLessThan(0.55)
  await change(page, { gridStyle: 'solid' })
  // 横线步长：每条线的价格都是步长的整数倍，线数跟价格范围除以步长对得上。
  const range = (await page.evaluate(() => window.panelHarness.chart()!.visiblePriceRange()))!
  const step = Math.round(((range.high - range.low) / 7) * 100) / 100
  await change(page, { gridStep: step })
  expect((await options(page)).gridStep).toBe(step)
  const stepped = await gridRows(page, blank)
  const prices = await page.evaluate(
    (ys) => ys.map((row) => window.panelHarness.chart()!.coordinateToPrice(row)!),
    stepped,
  )
  expect(stepped.length).toBeGreaterThanOrEqual(6)
  expect(stepped.length).toBeLessThanOrEqual(9)
  for (const price of prices) expect(Math.abs(price / step - Math.round(price / step))).toBeLessThan(0.05)
  // 步长太小（一屏超过 200 条）当没设：回到按刻度自动的几条。
  await change(page, { gridStep: 0.01 })
  expect((await gridRows(page, blank)).length).toBeLessThan(15)
  // 改回 0：按刻度自动。
  await change(page, { gridStep: 0 })
  expect((await options(page)).gridStep).toBeNull()
})

test('chart-settings-grid-bar-interval', async ({ page }) => {
  await openChart(page, { grid: 'vertical', gridColor: '#ff0000', gridOpacity: 100, symbolLabel: [], maxima: 'off' })
  // 竖线隔 5 根 K 线一条：相邻两条差 5 个柱距（8 CSS 像素）。顶上一条空白带里没有 K 线。
  await change(page, { gridBars: 5 })
  expect((await options(page)).gridBars).toBe(5)
  const columns = (await gridColumns(page, 3)).filter((x, index, all) => index === 0 || x - all[index - 1] > 1.5)
  expect(columns.length).toBeGreaterThan(5)
  const spacing = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return chart.logicalToCoordinate(1) - chart.logicalToCoordinate(0)
  })
  for (let at = 1; at < columns.length; at++)
    expect(Math.abs(columns[at] - columns[at - 1] - 5 * spacing)).toBeLessThan(1.5)
  // 间隔 2：线更密。
  await change(page, { gridBars: 2 })
  const dense = (await gridColumns(page, 3)).filter((x, index, all) => index === 0 || x - all[index - 1] > 1.5)
  expect(dense.length).toBeGreaterThan(columns.length * 2)
})

// —— ATAS 2.92：坐标轴背景与边框 ——

test('chart-settings-axis-borders', async ({ page }) => {
  await openChart(page, { axisBackground: '#0000ff', symbolLabel: [], maxima: 'off' })
  // 价格轴左边缘那一列：开着边框时有一条压在蓝底上的轴线（蓝加 8% 的白，红绿约 20），关了只有纯蓝。
  const edge = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    for (let x = 200; x < 700; x++) if (chart.regionAt(x, 30).kind === 'price') return x
    return -1
  })
  expect(edge).toBeGreaterThan(200)
  const lined = () =>
    page.evaluate((edge) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
      const dpr = el.width / el.getBoundingClientRect().width
      const left = Math.round((edge - 2) * dpr)
      const data = el.getContext('2d')!.getImageData(left, Math.round(30 * dpr), Math.round(5 * dpr), 1).data
      const out = { line: 0, pure: 0 }
      for (let at = 0; at < data.length; at += 4) {
        if (data[at + 2] > 200 && data[at] >= 12 && data[at] <= 60) out.line++
        if (data[at + 2] > 240 && data[at] < 4) out.pure++
      }
      return out
    }, edge)
  const on = await lined()
  expect(on.line).toBeGreaterThanOrEqual(1)
  expect(on.pure).toBeGreaterThanOrEqual(1)
  await change(page, { axisBorders: false })
  expect((await options(page)).axisBorders).toBe(false)
  const off = await lined()
  expect(off.line).toBe(0)
  expect(off.pure).toBeGreaterThanOrEqual(1)
  // 时间轴上边那条线同理：窗格底边那一行。
  const bottom = await page.evaluate(() => {
    const main = window.panelHarness.chart()!.panes()[0]
    return main.top + main.height
  })
  const timeLine = (offset: number) =>
    page.evaluate(
      ({ y, x }) => {
        const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
        const dpr = el.width / el.getBoundingClientRect().width
        const data = el.getContext('2d')!.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data
        return Array.from(data)
      },
      { y: bottom + offset, x: 100 },
    )
  expect((await timeLine(2))[2]).toBeGreaterThan(240)
  await change(page, { axisBorders: true })
  const withBorder = await timeLine(0)
  const withoutLine = await timeLine(3)
  expect(withBorder[0] + withBorder[1]).toBeGreaterThan(withoutLine[0] + withoutLine[1] + 10)
})

// —— ATAS 2.94：美国线线宽、十字星色、开收短横 ——

test('chart-settings-ohlc-bars', async ({ page }) => {
  await openChart(page, { chartType: 'bars', maxima: 'off', showVolume: false })
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  // 一根开收都离最高价较远、离左右邻居较近的 K 线：在最高价下面 2 个像素那一行，量竖线占几个设备像素。
  const bars = (await visibleBars(page)).filter(
    (bar) => bar.yo - bar.yh > 8 && bar.yc - bar.yh > 8 && Math.abs(bar.yo - bar.yc) > 8,
  )
  expect(bars.length).toBeGreaterThan(0)
  const bar = bars[0]
  const stem = (y: number) =>
    page.evaluate(
      ({ x, y }) => {
        const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
        const ratio = el.width / el.getBoundingClientRect().width
        const left = Math.round((x - 3) * ratio)
        const data = el.getContext('2d')!.getImageData(left, Math.round(y * ratio), Math.round(6 * ratio), 1).data
        let width = 0
        for (let at = 0; at < data.length; at += 4)
          if (Math.abs(data[at] - 20) + Math.abs(data[at + 1] - 19) + Math.abs(data[at + 2] - 17) > 90) width++
        return width
      },
      { x: bar.x, y },
    )
  const thin = await stem(bar.yh + 3)
  expect(thin).toBe(Math.max(1, Math.round(dpr)))
  await change(page, { barsWidth: 4 })
  expect((await options(page)).ohlcBars).toMatchObject({ width: 4 })
  expect(await stem(bar.yh + 3)).toBe(Math.round(4 * dpr))
  await change(page, { barsWidth: 1 })
  expect((await options(page)).ohlcBars.width).toBeNull()
  expect(await stem(bar.yh + 3)).toBe(thin)
  // 开收短横：开盘的短横在竖线左边，收盘的在右边；关了只剩竖线。
  const painted = (x0: number, x1: number, y: number) =>
    page.evaluate(
      ({ x0, x1, y }) => {
        const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
        const ratio = el.width / el.getBoundingClientRect().width
        const data = el
          .getContext('2d')!
          .getImageData(Math.round(x0 * ratio), Math.round(y * ratio) - 1, Math.round((x1 - x0) * ratio), 3).data
        let on = 0
        for (let at = 0; at < data.length; at += 4)
          if (Math.abs(data[at] - 20) + Math.abs(data[at + 1] - 19) + Math.abs(data[at + 2] - 17) > 90) on++
        return on
      },
      { x0, x1, y },
    )
  expect(await painted(bar.x - 5, bar.x - 1.5, bar.yo)).toBeGreaterThan(0)
  expect(await painted(bar.x + 1.5, bar.x + 5, bar.yc)).toBeGreaterThan(0)
  await change(page, { barsOpenTick: false })
  expect((await options(page)).ohlcBars).toMatchObject({ openTick: false, closeTick: true })
  expect(await painted(bar.x - 5, bar.x - 1.5, bar.yo)).toBe(0)
  expect(await painted(bar.x + 1.5, bar.x + 5, bar.yc)).toBeGreaterThan(0)
  await change(page, { barsCloseTick: false })
  expect(await painted(bar.x + 1.5, bar.x + 5, bar.yc)).toBe(0)
  expect(await stem(bar.yh + 3)).toBe(thin)
})

test('chart-settings-ohlc-bars-doji-color', async ({ page }) => {
  await openChart(page, { chartType: 'bars', maxima: 'off', showVolume: false })
  // 把一根可见的 K 线改成开收相等（十字星）：它的竖线用十字星色，别的 K 线仍是涨跌色。
  const target = (await visibleBars(page)).find((bar) => bar.yl - bar.yh > 12)!
  await page.evaluate((index) => {
    const series = window.panelHarness.chart()!.mainSeries()
    const bars = series.bars().map((bar, at) => (at === index ? { ...bar, close: bar.open } : bar))
    series.setData(bars)
  }, target.index)
  await change(page, { barsDoji: '#ff00ff' })
  expect((await options(page)).colors.doji).toBe('#ff00ff')
  const doji = await page.evaluate((index) => {
    const chart = window.panelHarness.chart()!
    const bar = chart.mainSeries().bars()[index]
    return {
      x: chart.timeToCoordinate(bar.time)!,
      high: chart.priceToCoordinate(bar.high)!,
      open: bar.open,
      close: bar.close,
    }
  }, target.index)
  expect(doji.open).toBe(doji.close)
  const stemColor = await pixel(page, doji.x, doji.high + 3)
  expect(near(stemColor, [255, 0, 255], 8)).toBe(true)
  // 去掉十字星色：回到涨色（开收相等算涨，跟以前一样）。
  await change(page, { barsDoji: '' })
  expect(near(await pixel(page, doji.x, doji.high + 3), [91, 211, 107], 8)).toBe(true)
})

// —— OpenMarket C62：成交量颜色 ——

test('chart-settings-volume-colors', async ({ page }) => {
  await openChart(page, { maxima: 'off' })
  const main = (await geometry(page)).main
  const band = { x0: 0, y0: main * 0.78, x1: 9999, y1: main }
  expect(await count(page, 0, band, CYANISH)).toBe(0)
  expect(await count(page, 0, band, MAGENTA)).toBe(0)
  await change(page, { volumeUpColor: '#00ccff', volumeDownColor: '#ff00ff' })
  expect((await options(page)).colors).toMatchObject({ volumeUp: '#00ccff', volumeDown: '#ff00ff' })
  expect(await count(page, 0, band, CYANISH)).toBeGreaterThan(200)
  expect(await count(page, 0, band, MAGENTA)).toBeGreaterThan(200)
  // 只改一边：另一边仍是涨跌色压 28% 透明。
  await change(page, { volumeDownColor: '' })
  expect(await count(page, 0, band, MAGENTA)).toBe(0)
  expect(await count(page, 0, band, CYANISH)).toBeGreaterThan(200)
})

// —— OpenMarket C62：品种图例的齿轮、设置栏里的新项 ——

test('chart-settings-legend-gear-opens-style-page', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1200, height: 600, toolbar: true, settingsWindow: true })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await expect(page.locator('.kc-setwin')).toHaveCount(0)
  const row = page.locator('.kc-legend-row.is-symbol')
  await row.hover()
  const gear = row.getByRole('button', { name: '图表设置' })
  // 不悬停时齿轮收着；悬停才出现。
  await page.mouse.move(2, 2)
  await expect(gear).toBeHidden()
  await row.hover()
  await expect(gear).toBeVisible()
  await expect(gear).toHaveAttribute('title', '图表设置')
  await gear.click()
  await expect(page.locator('.kc-setwin')).toBeVisible()
  // 点的就是这张图的设置：栏顶写着这张图的品种。
  await expect(page.locator('.kc-setwin')).toContainText('SIM1USDT.P')
  const seen = async (tabName: string, labels: string[]) => {
    await page.getByRole('tab', { name: tabName, exact: true }).click()
    for (const label of labels)
      await expect(page.locator('.kc-setwin').getByText(label, { exact: true }).first(), label).toBeVisible()
  }
  await seen('品种', ['K 线着色方式', '成交量颜色'])
  await seen('状态行', ['开高低收读数颜色'])
  await seen('画布', ['网格线型', '网格横线步长', '网格竖线间隔', '背景类型', '背景渐变下端'])
  await seen('坐标轴', ['坐标轴背景', '坐标轴边框'])
  // 线、基线、美国线的样式只在对应的图表类型下出现（#1745）。
  for (const [chartType, labels] of [
    ['line', ['线类图透明度']],
    ['baseline', ['基线颜色']],
    ['bars', ['美国线线宽', '美国线十字星色', '美国线开盘短横', '美国线收盘短横']],
  ] as const) {
    await openPanel(page, {
      kind: 'chart',
      symbol: SIM1,
      width: 1200,
      height: 600,
      toolbar: true,
      settingsWindow: true,
      settings: { chartType },
    })
    await page.locator('.kc-tool[aria-label="设置"]').click()
    await seen('品种', [...labels])
  }
})
