// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import {
  CYANISH,
  ORANGISH,
  YELLOWISH,
  change,
  count,
  expectSame,
  frames,
  matches,
  near,
  openChart,
  options,
  remember,
  scan,
} from './chart-pixels'

// 样式补齐（#213）：网格颜色与透明度、线类图颜色与线宽、现价线颜色与线型、十字线标签颜色。每一项都断言用户看得到的：画布上的像素
// （线的颜色与透明度、线的粗细、虚实、标签的底色与字色）和图表接口读回来的选项；改回默认后画布跟原来逐像素一样。模拟行情，时间固定在 03:00 UTC。
// 没有截图基线：这台机器生成不了官方镜像里的基线，所以「默认外观不变」靠两样证明：这里对着 main 上读出来的选项断言，
// 以及 PR 里写的改动前后画布指纹对比。

/** 模拟行情的图：背景 #141311，涨 #5bd36b、跌 #ff5a5a，线类图主题橙 #ff6a1f，十字线标签底 #26231e、字 #ede6d6。 */
const BACKGROUND = [20, 19, 17]
const UP = '#5bd36b'
const DOWN = '#ff5a5a'

/** 最新一根的位置（CSS 像素）与涨跌；它右边是空的（右侧留白），现价线在那里不被 K 线盖住。 */
async function lastBar(page: Page) {
  return page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 1]
    return { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.close)!, up: bar.close >= bar.open }
  })
}

async function pointCrosshair(page: Page) {
  const at = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 12]
    chart.setCrosshair({ time: bar.time, price: bar.close })
    return { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.close)! }
  })
  await frames(page)
  return at
}

// —— 网格 ——

type Run = { y: number; pixel: number[] }

/** 主层在 x（CSS 像素）这一列上、主图范围里跟背景不同的像素，连成一段一段：每段中心的 y（CSS 像素）与那里的 [r, g, b, a]。 */
function runsAt(page: Page, x: number): Promise<Run[]> {
  return page.evaluate(
    ({ x, background }) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
      const dpr = el.width / el.getBoundingClientRect().width
      const main = window.panelHarness.chart()!.panes()[0]
      const rows = Math.floor((main.top + main.height) * dpr)
      const column = el.getContext('2d')!.getImageData(Math.round(x * dpr), 0, 1, rows).data
      const runs: Run[] = []
      let from = -1
      for (let row = 0; row <= rows; row++) {
        const painted =
          row < rows && [0, 1, 2].some((channel) => Math.abs(column[row * 4 + channel] - background[channel]) > 2)
        if (painted && from < 0) from = row
        if (!painted && from >= 0) {
          const middle = Math.floor((from + row - 1) / 2)
          runs.push({ y: middle / dpr, pixel: Array.from(column.slice(middle * 4, middle * 4 + 4)) })
          from = -1
        }
      }
      return runs
    },
    { x, background: BACKGROUND },
  )
}

test('chart-style-grid-color-and-opacity', async ({ page }) => {
  // 只画横线时，最新一根右边的空白里只有网格线：每条横线是一段，中心像素就是网格线的颜色。默认是 4.5% 的白压在背景上。
  await openChart(page, { grid: 'horizontal', symbolLabel: [], maxima: 'off' })
  const at = (await lastBar(page)).x + 20
  const byDefault = await runsAt(page, at)
  expect(byDefault.length).toBeGreaterThanOrEqual(3)
  // 背景 #141311 上压 4.5% 的白：每个通道抬高 (255 − 底) × 0.045 ≈ 11。
  expect(byDefault[0].pixel.slice(0, 3).every((value, channel) => Math.abs(value - [31, 30, 28][channel]) <= 2)).toBe(
    true,
  )
  expect((await options(page)).colors.grid).toBe('rgba(255,255,255,0.045)')
  await remember(page, 'default')
  // 颜色与透明度：红色 100% 时中心像素是纯红，线的位置和条数不变。
  await change(page, { gridColor: '#ff0000', gridOpacity: 100 })
  expect((await options(page)).colors.grid).toBe('rgba(255,0,0,1)')
  const red = await runsAt(page, at)
  expect(red.map((run) => run.y)).toEqual(byDefault.map((run) => run.y))
  expect(red.every((run) => run.pixel.join() === '255,0,0,255')).toBe(true)
  // 50%：红通道 20 + (255 − 20) × 0.5 ≈ 137，绿蓝通道只剩一半。
  await change(page, { gridOpacity: 50 })
  const half = (await runsAt(page, at))[0].pixel
  expect(half[0]).toBeGreaterThan(130)
  expect(half[0]).toBeLessThan(145)
  expect(half[1]).toBeLessThan(14)
  // 方向照旧由「样式 › 网格」管：只画竖线时，空白里没有横线；竖线在最上面一条空白带里（涨跌的 K 线不到那里）看得到绿色；选「无」就都没有。
  await change(page, { grid: 'vertical', gridColor: '#00ff00', gridOpacity: 100 })
  const total = (await scan(page, 0, null, near('#00ff00'))).total
  const band = { x0: 0, y0: 2, x1: total - 70, y1: 8 }
  expect((await runsAt(page, at)).length).toBeLessThanOrEqual(1)
  expect(await count(page, 0, band, near('#00ff00'))).toBeGreaterThan(18)
  await change(page, { grid: 'none' })
  expect(await runsAt(page, at)).toEqual([])
  expect(await count(page, 0, band, near('#00ff00'))).toBe(0)
  // 改回默认：跟最初逐像素一样。
  await change(page, { grid: 'horizontal', gridColor: '', gridOpacity: 4.5 })
  await expectSame(page, 'default')
})

// —— 线类图 ——

test('chart-style-line-chart-color-and-width', async ({ page }) => {
  // 线类图（折线、带标记折线、阶梯线、面积图）默认是主题橙、2px。颜色换了以后，橙色从主层上消失、换成新颜色；线宽 4px 时线占的像素约是 2px 的两倍。
  await openChart(page, { chartType: 'line', maxima: 'off' })
  // 最新点的脉冲随时间变，先关掉，改回默认后才能逐像素比；脉冲的颜色另一项测。
  await page.evaluate(() => window.panelHarness.chart()!.applyOptions({ lastPrice: { pulse: false } }))
  await frames(page)
  const now = await options(page)
  expect(now).toMatchObject({ lineWidth: 2, colors: { line: '#ff6a1f', lineSeries: null } })
  const ink = () => count(page, 0, null, ORANGISH)
  const thin = await ink()
  expect(thin).toBeGreaterThan(300)
  expect(await count(page, 0, null, CYANISH)).toBe(0)
  await remember(page, 'default')
  await change(page, { lineChartWidth: 4 })
  expect((await options(page)).lineWidth).toBe(4)
  const thick = await ink()
  expect(thick / thin).toBeGreaterThan(1.5)
  expect(thick / thin).toBeLessThan(2.4)
  await change(page, { lineChartWidth: 1 })
  expect((await ink()) / thin).toBeLessThan(0.65)
  await change(page, { lineChartWidth: 2 })
  // 颜色：四种线类图都跟着换，橙色一点不剩；基线图（涨跌色）和蜡烛不读它。
  await change(page, { lineChartColor: '#00ccff' })
  expect((await options(page)).colors.lineSeries).toBe('#00ccff')
  for (const chartType of ['line', 'lineMarkers', 'step', 'area']) {
    await change(page, { chartType })
    expect(await count(page, 0, null, CYANISH), chartType).toBeGreaterThan(100)
    expect(await ink(), chartType).toBe(0)
  }
  for (const chartType of ['baseline', 'candles']) {
    await change(page, { chartType })
    expect(await count(page, 0, null, CYANISH), chartType).toBe(0)
  }
  // 改回默认：跟最初逐像素一样。
  await change(page, { chartType: 'line', lineChartColor: '' })
  await expectSame(page, 'default', [0])
})

test('chart-style-line-chart-pulse', async ({ page }) => {
  // 最新点的脉冲（上层画布）跟线一个颜色：默认橙，换了线类图颜色就是新颜色。
  await openChart(page, { chartType: 'line', maxima: 'off' })
  expect(await count(page, 1, null, ORANGISH)).toBeGreaterThan(5)
  expect(await count(page, 1, null, CYANISH)).toBe(0)
  await change(page, { lineChartColor: '#00ccff' })
  expect(await count(page, 1, null, CYANISH)).toBeGreaterThan(5)
  expect(await count(page, 1, null, ORANGISH)).toBe(0)
})

// —— 现价线 ——

type Dashes = { filled: number; width: number }

/**
 * 现价线在最新一根右边空白里（x 从 from 起 24 个 CSS 像素）的虚实：y 附近几行里，颜色接近 hex 的像素占最多的那一行，
 * 占这 24 个像素的比例。实线 1，虚线 2 + 3 约 0.4，点线 1 + 2 约 1/3，没有线 0。
 */
function dashes(page: Page, from: number, y: number, hex: string): Promise<Dashes> {
  return page.evaluate(
    ({ from, y, rgb }) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
      const dpr = el.width / el.getBoundingClientRect().width
      const left = Math.round(from * dpr)
      const width = Math.round(24 * dpr)
      const top = Math.round(y * dpr) - 3
      const data = el.getContext('2d')!.getImageData(left, top, width, 7).data
      let best = 0
      for (let row = 0; row < 7; row++) {
        let on = 0
        for (let column = 0; column < width; column++) {
          const at = (row * width + column) * 4
          if ([0, 1, 2].every((channel) => Math.abs(data[at + channel] - rgb[channel]) <= 8)) on++
        }
        best = Math.max(best, on)
      }
      return { filled: best / width, width }
    },
    { from, y, rgb: [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) },
  )
}

test('chart-style-last-price-color-and-style', async ({ page }) => {
  // 现价线默认跟最新一根的涨跌色、虚线；设了颜色，线和价格轴上的现价标签都换成它；线型实线 / 虚线 / 点线看得出区别。
  await openChart(page, { maxima: 'off' })
  const last = await lastBar(page)
  const natural = last.up ? UP : DOWN
  const from = last.x + 12
  const total = (await scan(page, 0, null, near(natural))).total
  const label = { x0: total - 70, x1: total, y0: last.y - 22, y1: last.y + 22 }
  const byDefault = await dashes(page, from, last.y, natural)
  expect(byDefault.filled).toBeGreaterThan(0.3)
  expect(byDefault.filled).toBeLessThan(0.5)
  expect(await count(page, 0, label, near(natural))).toBeGreaterThan(300)
  expect((await options(page)).colors.lastPrice).toBeNull()
  await remember(page, 'default')
  // 线型：实线连续、点线约三分之一。
  await change(page, { lastPriceStyle: 'solid' })
  expect((await options(page)).lastPrice.lineStyle).toBe('solid')
  expect((await dashes(page, from, last.y, natural)).filled).toBeGreaterThan(0.95)
  await change(page, { lastPriceStyle: 'dotted' })
  const dotted = await dashes(page, from, last.y, natural)
  expect(dotted.filled).toBeGreaterThan(0.25)
  expect(dotted.filled).toBeLessThan(0.42)
  // 颜色：线和标签底色都变，原来的涨跌色一点不剩。
  await change(page, { lastPriceStyle: 'dashed', lastPriceColor: '#ff00ff' })
  expect((await options(page)).colors.lastPrice).toBe('#ff00ff')
  const magenta = await dashes(page, from, last.y, '#ff00ff')
  expect(magenta.filled).toBeGreaterThan(0.3)
  expect(magenta.filled).toBeLessThan(0.5)
  expect((await dashes(page, from, last.y, natural)).filled).toBe(0)
  expect(await count(page, 0, label, near('#ff00ff'))).toBeGreaterThan(300)
  expect(await count(page, 0, label, near(natural))).toBe(0)
  // 只开标签、不画线时，线型没有可看的，颜色照样管标签。
  await change(page, { symbolLabel: ['value'] })
  expect((await dashes(page, from, last.y, '#ff00ff')).filled).toBe(0)
  expect(await count(page, 0, label, near('#ff00ff'))).toBeGreaterThan(300)
  // 改回默认：跟最初逐像素一样。
  await change(page, { symbolLabel: ['value', 'line'], lastPriceColor: '', lastPriceStyle: 'dashed' })
  await expectSame(page, 'default')
})

test('chart-style-symbol-label-parts', async ({ page }) => {
  // 商品代码多选（名称 / 值 / 线形图）：值是价格轴上的最新价标签，线形图是最新价横线，各自能开关；都不选什么也不画。
  // 看的是像素：横线是现价线那一行里的虚线，标签是价格轴上那块底色。
  await openChart(page, { maxima: 'off' })
  const last = await lastBar(page)
  const natural = last.up ? UP : DOWN
  const from = last.x + 12
  const total = (await scan(page, 0, null, near(natural))).total
  const label = { x0: total - 70, x1: total, y0: last.y - 22, y1: last.y + 22 }
  const drawn = async () => ({
    line: (await dashes(page, from, last.y, natural)).filled > 0.3,
    label: (await count(page, 0, label, near(natural))) > 300,
  })
  expect(await drawn()).toEqual({ line: true, label: true })
  expect((await options(page)).lastPrice).toMatchObject({ line: true, label: 'both', name: null })
  await change(page, { symbolLabel: ['line'] })
  expect(await drawn()).toEqual({ line: true, label: false })
  expect((await options(page)).lastPrice).toMatchObject({ line: true, label: 'line' })
  await change(page, { symbolLabel: ['value'] })
  expect(await drawn()).toEqual({ line: false, label: true })
  expect((await options(page)).lastPrice).toMatchObject({ line: false, label: 'label' })
  await change(page, { symbolLabel: [] })
  expect(await drawn()).toEqual({ line: false, label: false })
  expect((await options(page)).lastPrice).toMatchObject({ line: false, label: 'off' })
  // 旧存档里的旧键（最新价 关 / 标签 / 线 / 两者）不再认，按默认画。
  await change(page, { symbolLabel: ['value', 'line'], axisLastPrice: 'off', lastPriceName: true })
  expect(await drawn()).toEqual({ line: true, label: true })
  expect((await options(page)).lastPrice).toMatchObject({ line: true, label: 'both', name: null })
})

// —— 十字线标签 ——

test('chart-style-crosshair-label-colors', async ({ page }) => {
  // 十字线在价格轴（右）和时间轴（下）上的标签：默认底 #26231e、字 #ede6d6（主题色）。改了底色，两个标签都换；改了字色，字换。
  // 图上别的标签（极值标注、现价标签）不跟着变：主层画布逐像素不变。
  await openChart(page, {})
  const at = await pointCrosshair(page)
  const main = await page.evaluate(() => window.panelHarness.chart()!.panes()[0])
  const total = (await scan(page, 1, null, near('#26231e', true))).total
  const price = { x0: total - 70, x1: total, y0: at.y - 12, y1: at.y + 12 }
  const time = { x0: 0, x1: total, y0: main.top + main.height + 1, y1: main.top + main.height + 27 }
  const pill = near('#26231e', true)
  expect(await count(page, 1, price, pill)).toBeGreaterThan(300)
  expect(await count(page, 1, time, pill)).toBeGreaterThan(1500)
  expect(await count(page, 1, null, YELLOWISH)).toBe(0)
  expect((await options(page)).colors).toMatchObject({ crosshairAxisLabel: null, crosshairAxisLabelText: null })
  await remember(page, 'default')
  await change(page, { crosshairLabelBackground: '#0044cc' })
  expect((await options(page)).colors).toMatchObject({ crosshairAxisLabel: '#0044cc', crosshairLabel: '#26231e' })
  const blue = near('#0044cc', true)
  expect(await count(page, 1, price, blue)).toBeGreaterThan(300)
  expect(await count(page, 1, time, blue)).toBeGreaterThan(1500)
  expect(await count(page, 1, null, pill)).toBe(0)
  await change(page, { crosshairLabelText: '#ffcc00' })
  expect((await options(page)).colors.crosshairAxisLabelText).toBe('#ffcc00')
  expect(await count(page, 1, price, YELLOWISH)).toBeGreaterThan(5)
  expect(await count(page, 1, time, YELLOWISH)).toBeGreaterThan(15)
  // 上层变了，主层（极值标注的底与字、现价标签、网格、K 线）一个像素没动。
  expect(await matches(page, 'default', [1])).toBe(false)
  await expectSame(page, 'default', [0])
  // 改回默认：两层都跟最初逐像素一样。
  await change(page, { crosshairLabelBackground: '', crosshairLabelText: '' })
  await pointCrosshair(page)
  await expectSame(page, 'default')
})

// —— 默认不变 ——

test('chart-style-colors-defaults-unchanged', async ({ page }) => {
  // main（6fd8948）上默认设置下 chart.options() 里这几项的值，2026-10-10 在 main 上读出来（跟 chart-canvas.spec.ts 的 MAIN 同一次）。
  // 样式补齐加进来以后，默认设置下引擎拿到的这几项必须逐项相等；新加的几项在默认下是「跟以前一样」的值（null 跟以前跟的那个、2px、虚线）。
  await openChart(page, {})
  const now = await options(page)
  expect(now.colors).toMatchObject({
    grid: 'rgba(255,255,255,0.045)',
    line: '#ff6a1f',
    crosshairLabel: '#26231e',
    crosshairLabelText: '#ede6d6',
    up: UP,
    down: DOWN,
  })
  expect(now.colors).toMatchObject({
    lineSeries: null,
    lastPrice: null,
    crosshairAxisLabel: null,
    crosshairAxisLabelText: null,
  })
  expect(now.lineWidth).toBe(2)
  expect(now.lastPrice).toMatchObject({ line: true, label: 'both', lineStyle: 'dashed' })
})
