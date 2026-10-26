// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import {
  AO_DOWN,
  AO_SCRIPT,
  AO_UP,
  BOLLINGER_SCRIPT,
  ENGULFING_BEAR,
  ENGULFING_BULL,
  ENGULFING_SCRIPT,
  HEIKIN_ASHI_SCRIPT,
  PIVOT_HIGH,
  PIVOT_LOW,
  PIVOTS_SCRIPT,
  PAINT_ABOVE,
  PAINT_BELOW,
  PAINT_SCRIPT,
  RSI_SCRIPT,
  SESSION_ASIA,
  SESSION_LONDON,
  SESSION_NEW_YORK,
  SESSIONS_SCRIPT,
} from '../src/analysis/script/golden-scripts'
import { SIM1, openPanel } from './support'

// 指标脚本（决策记录 0036）：图层上存一段 AssemblyScript 与声明，Worker 里编译成 WASM、逐根跑，结果画在图上。
// 看用户看到的：主图上那条线所在的像素是声明里的颜色；不合规的脚本在图例里写出原因、不画。

const EMA = `
let ema: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  ema = isNaN(ema) ? close : 0.2 * close + 0.8 * ema
  out(0, ema)
}`

const script = (definition: object) => JSON.stringify(definition)

async function open(page: Page, text: string, params?: Record<string, number>) {
  await page.setViewportSize({ width: 680, height: 460 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    layers: [{ id: 's1', ref: 'script', hidden: false, script: text, params }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

test('chart-script', async ({ page }) => {
  await open(
    page,
    script({ title: '脚本 EMA', outputs: [{ title: 'EMA', kind: 'line', color: '#00ff00' }], source: EMA }),
  )
  // 第一次要下载并跑编译器，给足时间；算完图表重算，studyData 里有这条线。
  await page.waitForFunction(
    () =>
      window.panelHarness
        .chart()!
        .studyData()
        .some((study) => study.id === 's1' && study.plots[0]?.values.some((v) => v !== null)),
    undefined,
    { timeout: 30_000 },
  )
  await expect(page.locator('.kc-legend')).toContainText('脚本 EMA')
  // 看得见的最后一根上，线的值所在的像素是绿的（主图上没有别的绿色：K 线是涨跌色）。
  const green = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const study = chart.studyData().find((item) => item.id === 's1')!
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const context = canvas.getContext('2d')!
      let hits = 0
      let tried = 0
      for (let index = Math.ceil(range.from) + 2; index < Math.floor(range.to) - 2; index += 5) {
        const value = study.plots[0].values[index]
        if (value === null || value === undefined) continue
        const x = Math.round(chart.logicalToCoordinate(index) * scale)
        const y = Math.round(chart.priceToCoordinate(value)! * scale)
        tried++
        const data = context.getImageData(x - 1, y - 2, 3, 5).data
        for (let at = 0; at < data.length; at += 4)
          if (data[at + 1] > 180 && data[at] < 120 && data[at + 2] < 120) {
            hits++
            break
          }
      }
      return tried > 5 && hits / tried > 0.8
    })
  await expect.poll(green, { timeout: 5_000 }).toBe(true)
})

test('chart-script-invalid', async ({ page }) => {
  // 要了不放行的导入（Math.random 要 env.seed）：不画，图例里写原因。
  await open(
    page,
    script({
      title: '随机',
      outputs: [{ title: 'R', kind: 'line', color: '#00ff00' }],
      source:
        'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, Math.random()) }',
    }),
  )
  await expect(page.locator('.kc-legend')).toContainText('not allowed: env.seed', { timeout: 30_000 })
  expect(
    await page.evaluate(
      () =>
        window.panelHarness
          .chart()!
          .studyData()
          .find((item) => item.id === 's1')?.plots ?? [],
    ),
  ).toEqual([])
})

test('chart-script-timeout', async ({ page }) => {
  // 死循环停不下来：跑超过 2 秒就结束 Worker，图例写超时，图照常能用。
  await open(
    page,
    script({
      title: '死循环',
      outputs: [{ title: 'X', kind: 'line', color: '#00ff00' }],
      source:
        'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { while (true) {} }',
    }),
  )
  await expect(page.locator('.kc-legend')).toContainText('timeout', { timeout: 30_000 })
})

test('chart-script-inputs', async ({ page }) => {
  // 脚本声明的参数（照 Pine 的 input）在图层设置里调：长度改成 1，EMA 就是收盘价；线的颜色也在这里改。
  const definition = script({
    title: '脚本 EMA',
    inputs: [{ key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500 }],
    outputs: [{ title: 'EMA', kind: 'line', color: '#00ff00' }],
    source: `
let ema: f64 = NaN
export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {
  const k = 2.0 / (input(0) + 1.0)
  ema = isNaN(ema) ? close : close * k + ema * (1.0 - k)
  out(0, ema)
}`,
  })
  await page.setViewportSize({ width: 1200, height: 600 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1100,
    height: 500,
    toolbar: true,
    settingsDock: true,
    layers: [{ id: 's1', ref: 'script', hidden: false, script: definition }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  // 图例写参数的值（照 TradingView「EMA 20」）。
  await expect(page.locator('.kc-legend')).toContainText('脚本 EMA 20', { timeout: 30_000 })
  const followsClose = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const values = chart.studyData().find((study) => study.id === 's1')?.plots[0]?.values ?? []
      const closes = chart
        .mainSeries()
        .bars()
        .map((bar) => bar.close)
      return values.length > 0 && values.every((value, index) => value === closes[index])
    })
  expect(await followsClose()).toBe(false)

  await page.locator('.kc-tool[aria-label="设置"]').click()
  await page.locator('.kc-dock-object.is-menu').click()
  await page
    .getByRole('menu', { name: '设置对象' })
    .getByRole('menuitemcheckbox', { name: /脚本 EMA/ })
    .click()
  const dock = page.locator('.kc-dock')
  await expect(dock.getByLabel('EMA 的颜色')).toHaveValue('#00ff00')
  const length = dock.getByRole('spinbutton', { name: '长度' })
  await length.fill('1')
  await length.press('Enter')
  await expect.poll(followsClose, { timeout: 30_000 }).toBe(true)
  await expect(page.locator('.kc-legend')).toContainText('脚本 EMA 1')
})

/** 一个像素的 rgb（画布里按设备像素取）。 */
type Rgb = [number, number, number]

// 填充与水平区间的底色是半透明的：取一个不在带里的像素当「没涂」的底色，按声明的颜色与透明度合成出该有的颜色，再看带里的像素是不是它。
const near = (a: Rgb, b: Rgb, tolerance: number) => a.every((value, at) => Math.abs(value - b[at]) <= tolerance)
const compose = (base: Rgb, hex: string, opacity: number): Rgb => {
  const color = Number.parseInt(hex.slice(1), 16)
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((value, at) =>
    Math.round(base[at] * (1 - opacity) + value * opacity),
  ) as Rgb
}

async function waitForColumns(page: Page, plots: number) {
  await page.waitForFunction(
    (count) =>
      window.panelHarness
        .chart()!
        .studyData()
        .some(
          (study) => study.id === 's1' && study.plots.length >= count && study.plots[0].values.some((v) => v !== null),
        ),
    plots,
    { timeout: 30_000 },
  )
}

test('chart-script-fill', async ({ page }) => {
  // 布林带（声明里 fills 把上下轨之间涂色）：两根 K 线之间的空隙里，上轨与中轨之间的像素是填充色合成后的颜色，
  // 不是没涂的底色；上方不在带里的像素是底色。
  await open(page, script(BOLLINGER_SCRIPT))
  await waitForColumns(page, 3)
  const [fill] = BOLLINGER_SCRIPT.fills
  const seen = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const study = chart.studyData().find((item) => item.id === 's1')!
    const range = chart.visibleLogicalRange()!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const context = canvas.getContext('2d')!
    const pixel = (x: number, y: number) =>
      Array.from(context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3))
    const samples: { inside: number[]; outside: number[] }[] = []
    for (let index = Math.ceil(range.from) + 2; index < Math.floor(range.to) - 2; index += 3) {
      const [upper, basis] = study.plots
      const [u0, u1, b0, b1] = [
        upper.values[index],
        upper.values[index + 1],
        basis.values[index],
        basis.values[index + 1],
      ]
      if (u0 == null || u1 == null || b0 == null || b1 == null) continue
      // 两根 K 线中间：没有蜡烛与影线。
      const x = (chart.logicalToCoordinate(index) + chart.logicalToCoordinate(index + 1)) / 2
      const top = chart.priceToCoordinate((u0 + u1) / 2)!
      const middle = chart.priceToCoordinate((b0 + b1) / 2)!
      if (middle - top < 12) continue
      samples.push({ inside: pixel(x, (top + middle) / 2), outside: pixel(x, top - 8) })
    }
    return samples
  })
  expect(seen.length).toBeGreaterThan(5)
  const hits = seen.filter(
    ({ inside, outside }) =>
      near(inside as Rgb, compose(outside as Rgb, fill.color, fill.opacity), 6) &&
      !near(inside as Rgb, outside as Rgb, 12),
  )
  expect(hits.length / seen.length).toBeGreaterThan(0.6)
})

test('chart-script-fill-levels', async ({ page }) => {
  // RSI（水平区间的上下界绑着参数）：参数设成 40 与 55，副图里 40 到 55 之间涂了底色、55 以上没涂；
  // 区间画在参数的位置上，不是声明里的 30 与 70。
  await open(page, script(RSI_SCRIPT), { lower: 40, upper: 55 })
  await waitForColumns(page, 1)
  const seen = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const pane = chart.panes().find((item) => item.id === 's1')!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const context = canvas.getContext('2d')!
    const x = chart.panes()[0].left + 6
    const yOf = (price: number) => pane.top + chart.priceToCoordinate(price, 's1')!
    const pixel = (y: number) =>
      Array.from(context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3))
    const upper = yOf(55)
    return { inside: pixel(yOf(47.5)), above: pixel(upper - 6), room: upper - 6 - pane.top }
  })
  const [band] = RSI_SCRIPT.level_bands
  expect(seen.room).toBeGreaterThan(2)
  expect(near(seen.inside as Rgb, compose(seen.above as Rgb, band.color, band.opacity), 6)).toBe(true)
  expect(near(seen.inside as Rgb, seen.above as Rgb, 12)).toBe(false)
})

test('chart-script-color-by', async ({ page }) => {
  // AO 着色柱（柱用 color_by 指向隐藏槽，比上一根高 = 1 取调色板第 2 色，否则取第 1 色）：副图里找一批涨色柱与一批跌色柱，
  // 柱身中间的像素分别是调色板的两色；两种都要有，不能整排只有一种颜色。
  await open(page, script(AO_SCRIPT))
  await waitForColumns(page, 1)
  const seen = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const study = chart.studyData().find((item) => item.id === 's1')!
    const pane = chart.panes().find((item) => item.id === 's1')!
    const range = chart.visibleLogicalRange()!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const context = canvas.getContext('2d')!
    const [ao] = study.plots
    const rising = study.plots.length > 1 ? study.plots[1].values : null
    const result: { up: number[][]; down: number[][]; rising: boolean } = { up: [], down: [], rising: rising !== null }
    for (let index = Math.ceil(range.from) + 1; index < Math.floor(range.to) - 1; index++) {
      const value = ao.values[index]
      const previous = ao.values[index - 1]
      if (value == null || previous == null) continue
      // 柱身中间：零线与柱顶之间；柱太矮的不取。
      const zero = pane.top + chart.priceToCoordinate(0, 's1')!
      const top = pane.top + chart.priceToCoordinate(value, 's1')!
      if (Math.abs(zero - top) < 8) continue
      const x = chart.logicalToCoordinate(index)
      const y = (zero + top) / 2
      const pixel = Array.from(
        context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3),
      )
      ;(value > previous ? result.up : result.down).push(pixel)
    }
    return result
  })
  const hex = (color: string): Rgb => {
    const value = Number.parseInt(color.slice(1), 16)
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
  }
  expect(seen.up.length).toBeGreaterThan(3)
  expect(seen.down.length).toBeGreaterThan(3)
  const share = (pixels: number[][], color: string) =>
    pixels.filter((pixel) => near(pixel as Rgb, hex(color), 6)).length / pixels.length
  expect(share(seen.up, AO_UP)).toBeGreaterThan(0.9)
  expect(share(seen.down, AO_DOWN)).toBeGreaterThan(0.9)
})

const hexRgb = (color: string): Rgb => {
  const value = Number.parseInt(color.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

test('chart-script-shapes', async ({ page }) => {
  // 枢轴脚本（标签框写价格）与吞没脚本（三角写名字）叠在主图上。形态由页面里按定义另算一遍（不读脚本的输出）：
  // 枢轴高点在确认的那一根（右边第 length 根）的高点上方画标签框，所以那一根高点上方的像素里有标签框的颜色、低点下方没有；
  // 看涨吞没那一根低点下方有三角的颜色。
  const length = 3
  // 这一条看标签画在确认的那一根上：用去掉 offset 的枢轴（金样例的 offset 是 length 默认值 5 的负数，这里 length 是 3）。
  const unshifted = {
    ...PIVOTS_SCRIPT,
    outputs: PIVOTS_SCRIPT.outputs.map(({ offset: _offset, ...output }) => output),
  }
  await page.setViewportSize({ width: 1000, height: 600 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 960,
    height: 540,
    layers: [
      { id: 's1', ref: 'script', hidden: false, script: script(unshifted), params: { length } },
      { id: 's2', ref: 'script', hidden: false, script: script(ENGULFING_SCRIPT) },
    ],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  // 两个脚本都要算完：编译器第一次要下载，两个图层各开一个 Worker。
  await page.waitForFunction(
    () => {
      const data = window.panelHarness.chart()!.studyData()
      return ['s1', 's2'].every((id) => data.some((study) => study.id === id))
    },
    undefined,
    { timeout: 30_000 },
  )
  const cases = {
    high: hexRgb(PIVOT_HIGH),
    low: hexRgb(PIVOT_LOW),
    bull: hexRgb(ENGULFING_BULL),
    bear: hexRgb(ENGULFING_BEAR),
  }
  // 脚本是异步算的，等画布上出现枢轴高点标签框的颜色再取证。
  const probe = () =>
    page.evaluate(
      ({ length, cases }) => {
        const chart = window.panelHarness.chart()!
        const bars = chart.mainSeries().bars()
        const range = chart.visibleLogicalRange()!
        const canvas = chart.screenshot()
        const scale = canvas.width / chart.element.clientWidth
        const context = canvas.getContext('2d')!
        // 以 (x, y) 为中心、半宽 halfWidth 的竖条里，有多少像素是这个颜色（容差 6）。
        const count = (x: number, from: number, to: number, halfWidth: number, rgb: number[]) => {
          const left = Math.round((x - halfWidth) * scale)
          const top = Math.round(Math.min(from, to) * scale)
          const data = context.getImageData(
            left,
            top,
            Math.round(halfWidth * 2 * scale),
            Math.max(1, Math.round(Math.abs(to - from) * scale)),
          ).data
          let hits = 0
          for (let at = 0; at < data.length; at += 4)
            if (rgb.every((value, channel) => Math.abs(data[at + channel] - value) <= 6)) hits++
          return hits
        }
        const visible = (index: number) => index > range.from + 1 && index < range.to - 1
        const result = {
          highs: [] as number[][],
          lows: [] as number[][],
          bulls: [] as number[][],
          bears: [] as number[][],
        }
        for (let index = 2 * length; index < bars.length; index++) {
          if (!visible(index)) continue
          const x = chart.logicalToCoordinate(index)
          const high = chart.priceToCoordinate(bars[index].high)!
          const low = chart.priceToCoordinate(bars[index].low)!
          const centre = index - length
          const window_ = bars.slice(centre - length, centre + length + 1).filter((_, at) => at !== length)
          const isHigh = window_.every((bar) => bar.high < bars[centre].high)
          const isLow = window_.every((bar) => bar.low > bars[centre].low)
          // 标签框在高点上方、尖角朝下；取高点上方 40 像素的竖条（框宽过半个字距，取 ±8）。
          result.highs.push([
            isHigh ? 1 : 0,
            count(x, high - 40, high - 1, 8, cases.high),
            count(x, low + 1, low + 40, 8, cases.high),
          ])
          result.lows.push([
            isLow ? 1 : 0,
            count(x, low + 1, low + 40, 8, cases.low),
            count(x, high - 40, high - 1, 8, cases.low),
          ])
          const previous = bars[index - 1]
          const bar = bars[index]
          const bull =
            previous.close < previous.open &&
            bar.close > bar.open &&
            bar.open <= previous.close &&
            bar.close >= previous.open
          const bear =
            previous.close > previous.open &&
            bar.close < bar.open &&
            bar.open >= previous.close &&
            bar.close <= previous.open
          result.bulls.push([
            bull ? 1 : 0,
            count(x, low + 3, low + 60, 2, cases.bull),
            count(x, high - 30, high - 1, 8, cases.bull),
          ])
          result.bears.push([
            bear ? 1 : 0,
            count(x, high - 60, high - 3, 2, cases.bear),
            count(x, low + 1, low + 30, 8, cases.bear),
          ])
        }
        return result
      },
      { length, cases },
    )
  await expect
    .poll(async () => (await probe()).highs.some(([expected, own]) => expected === 1 && own > 0), { timeout: 30_000 })
    .toBe(true)
  const seen = await probe()
  // 每一类：该有的那几根有自己颜色的像素（标签框、三角），不该有的几根（别的根、另一边）没有。
  for (const [name, rows, minimum] of [
    ['枢轴高点标签框', seen.highs, 40],
    ['枢轴低点标签框', seen.lows, 40],
    ['看涨吞没三角', seen.bulls, 6],
    ['看跌吞没三角', seen.bears, 6],
  ] as const) {
    const expected = rows.filter(([want]) => want === 1)
    expect(expected.length, `${name}：样本里要有这种形态`).toBeGreaterThan(0)
    for (const [, own, opposite] of expected) {
      expect(own, `${name}：自己那一边`).toBeGreaterThanOrEqual(minimum)
      expect(opposite, `${name}：另一边不该有`).toBe(0)
    }
  }
})

test('chart-script-offset', async ({ page }) => {
  // 枢轴金样例（length 5，offset -5）：脚本在确认的那一根（右边第 5 根）写值，offset 把标签挪回枢轴那一根。
  // 枢轴所在的根由页面里按定义另算（不读脚本的输出）：那一根高点上方有标签框的颜色，确认那一根的高点上方没有（低点对称）。
  const length = 5
  await page.setViewportSize({ width: 1000, height: 600 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 960,
    height: 540,
    layers: [{ id: 's1', ref: 'script', hidden: false, script: script(PIVOTS_SCRIPT) }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.waitForFunction(
    () =>
      window.panelHarness
        .chart()!
        .studyData()
        .some((study) => study.id === 's1'),
    undefined,
    {
      timeout: 30_000,
    },
  )
  const colors = { high: hexRgb(PIVOT_HIGH), low: hexRgb(PIVOT_LOW) }
  const probe = () =>
    page.evaluate(
      ({ length, colors }) => {
        const chart = window.panelHarness.chart()!
        const bars = chart.mainSeries().bars()
        const range = chart.visibleLogicalRange()!
        const canvas = chart.screenshot()
        const scale = canvas.width / chart.element.clientWidth
        const context = canvas.getContext('2d')!
        const count = (x: number, from: number, to: number, rgb: number[]) => {
          const data = context.getImageData(
            Math.round((x - 8) * scale),
            Math.round(Math.min(from, to) * scale),
            Math.round(16 * scale),
            Math.max(1, Math.round(Math.abs(to - from) * scale)),
          ).data
          let hits = 0
          for (let at = 0; at < data.length; at += 4)
            if (rgb.every((value, channel) => Math.abs(data[at + channel] - value) <= 6)) hits++
          return hits
        }
        const visible = (index: number) => index > range.from + 1 && index < range.to - 1
        const rows = { highs: [] as number[][], lows: [] as number[][] }
        for (let pivot = length; pivot + length < bars.length; pivot++) {
          const confirm = pivot + length
          if (!visible(pivot) || !visible(confirm)) continue
          const around = bars.slice(pivot - length, confirm + 1).filter((_, at) => at !== length)
          const isHigh = around.every((bar) => bar.high < bars[pivot].high)
          const isLow = around.every((bar) => bar.low > bars[pivot].low)
          // 标签框在高点上方（低点下方）40 像素内。
          const above = (index: number, rgb: number[]) =>
            count(
              chart.logicalToCoordinate(index),
              chart.priceToCoordinate(bars[index].high)! - 40,
              chart.priceToCoordinate(bars[index].high)! - 1,
              rgb,
            )
          const below = (index: number, rgb: number[]) =>
            count(
              chart.logicalToCoordinate(index),
              chart.priceToCoordinate(bars[index].low)! + 1,
              chart.priceToCoordinate(bars[index].low)! + 40,
              rgb,
            )
          // [是不是枢轴, 枢轴那一根上的框像素, 确认那一根上的框像素]
          rows.highs.push([isHigh ? 1 : 0, above(pivot, colors.high), above(confirm, colors.high)])
          rows.lows.push([isLow ? 1 : 0, below(pivot, colors.low), below(confirm, colors.low)])
        }
        return rows
      },
      { length, colors },
    )
  await expect
    .poll(async () => (await probe()).highs.some(([expected, own]) => expected === 1 && own > 0), { timeout: 30_000 })
    .toBe(true)
  const seen = await probe()
  for (const [name, rows] of [
    ['枢轴高点', seen.highs],
    ['枢轴低点', seen.lows],
  ] as const) {
    const pivots = rows.filter(([want]) => want === 1)
    expect(pivots.length, `${name}：样本里要有枢轴`).toBeGreaterThan(0)
    for (const [, atPivot, atConfirm] of pivots) {
      expect(atPivot, `${name}：枢轴那一根上有标签框`).toBeGreaterThanOrEqual(40)
      expect(atConfirm, `${name}：确认那一根上没有`).toBe(0)
    }
  }
})

// 时段背景与 K 线涂色用的行情时间：10:30 UTC，看得见的 5 个多小时跨亚洲（0 到 8 点）与伦敦（8 到 13 点）两段。
const SESSION_TIME = Date.UTC(2026, 9, 8, 10, 30)

// 涂色用的行情时间：看得见的这一段里收盘价有在 20 均线之上的，也有之下的。
const PAINT_TIME = Date.UTC(2026, 9, 8, 0, 30)

async function openAt(page: Page, text: string, time = SESSION_TIME) {
  await page.setViewportSize({ width: 680, height: 460 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    time,
    layers: [{ id: 's1', ref: 'script', hidden: false, script: text }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

test('chart-script-background', async ({ page }) => {
  // 时段背景（background 槽：UTC 小时 0 到 8 取调色板第 1 色，8 到 13 取第 2 色；默认不透明度 0.1）：看得见的每一根 K 线，
  // 高点上方（避开实体与影线）的竖条像素是该时段的颜色按透明度合成在图底色上的结果；图底色取最后一根右边没有数据的空白处同一高度。
  // 时段由页面里按 K 线的时间另算，不读脚本的输出；两个时段的颜色都要见到，且都跟没涂的底色看得出区别。
  await openAt(page, script(SESSIONS_SCRIPT))
  const opacity = 0.1
  const probe = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const context = canvas.getContext('2d')!
      const pixelAt = (x: number, y: number) =>
        Array.from(context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3))
      const rows: { want: number; pixel: number[]; base: number[] }[] = []
      for (let index = Math.ceil(range.from) + 1; index < Math.min(bars.length, Math.floor(range.to) - 1); index++) {
        const hour = new Date(bars[index].time).getUTCHours()
        const want = hour < 8 ? 0 : hour < 13 ? 1 : hour < 21 ? 2 : -1
        const y = chart.priceToCoordinate(bars[index].high)! - 6
        if (y < 4) continue
        rows.push({
          want,
          pixel: pixelAt(chart.logicalToCoordinate(index), y),
          base: pixelAt(chart.logicalToCoordinate(bars.length + 1), y),
        })
      }
      return rows
    })
  const colors = [SESSION_ASIA, SESSION_LONDON, SESSION_NEW_YORK].map(hexRgb)
  const matches = async () =>
    (await probe()).filter(
      ({ want, pixel, base }) =>
        want >= 0 &&
        near(pixel as Rgb, compose(base as Rgb, [SESSION_ASIA, SESSION_LONDON, SESSION_NEW_YORK][want], opacity), 4),
    )
  await expect.poll(async () => (await matches()).length, { timeout: 30_000 }).toBeGreaterThan(20)
  const painted = (await probe()).filter(({ want }) => want >= 0)
  expect(painted.length).toBeGreaterThan(20)
  expect((await matches()).length / painted.length).toBeGreaterThan(0.9)
  expect(new Set(painted.map(({ want }) => want)).size, '两个时段都要在图上').toBeGreaterThanOrEqual(2)
  // 淡淡一层：涂过的竖条跟没涂的底色看得出区别（至少差 8），但远不到实色（离纯色很远）。
  const sample = painted.find(({ want }) => want >= 0)!
  expect(near(sample.pixel as Rgb, sample.base as Rgb, 7), '跟底色要看得出区别').toBe(false)
  expect(near(sample.pixel as Rgb, colors[sample.want], 100), '不能是实色').toBe(false)
  await page.screenshot({ path: '.scratchpad/1144-sessions.png' })
})

test('chart-script-background-paint', async ({ page }) => {
  // K 线涂色（paint 槽：收在 20 根均线之上取第 1 色，之下取第 2 色）：实体够高的 K 线，实体中心的像素是涂的颜色；
  // 均线由页面里按收盘价另算，不读脚本的输出。涨跌的 K 线都有，涂的是均线的位置关系，不是涨跌。
  await openAt(page, script(PAINT_SCRIPT), PAINT_TIME)
  const probe = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const context = canvas.getContext('2d')!
      const rows: { want: number; pixel: number[] }[] = []
      for (
        let index = Math.max(20, Math.ceil(range.from) + 1);
        index < Math.min(bars.length, Math.floor(range.to) - 1);
        index++
      ) {
        const mean = bars.slice(index - 19, index + 1).reduce((sum, bar) => sum + bar.close, 0) / 20
        if (bars[index].close === mean) continue
        const open = chart.priceToCoordinate(bars[index].open)!
        const close = chart.priceToCoordinate(bars[index].close)!
        if (Math.abs(open - close) < 5) continue
        const x = chart.logicalToCoordinate(index)
        const pixel = Array.from(
          context.getImageData(Math.round(x * scale), Math.round(((open + close) / 2) * scale), 1, 1).data.slice(0, 3),
        )
        rows.push({ want: bars[index].close > mean ? 0 : 1, pixel })
      }
      return rows
    })
  const colors = [PAINT_ABOVE, PAINT_BELOW].map(hexRgb)
  const matches = async () => (await probe()).filter(({ want, pixel }) => near(pixel as Rgb, colors[want], 6))
  await expect.poll(async () => (await matches()).length, { timeout: 30_000 }).toBeGreaterThan(10)
  const rows = await probe()
  expect((await matches()).length / rows.length).toBeGreaterThan(0.9)
  expect(new Set(rows.map(({ want }) => want)).size, '均线上下的两种都要见到').toBe(2)
  await page.screenshot({ path: '.scratchpad/1144-paint.png' })
})

test('chart-script-candles', async ({ page }) => {
  // 平均 K 线（candles 槽，开高低在三个隐藏槽）画在副图：没给 color_by，按收 ≥ 开用主图的涨跌色。平均 K 线由页面里按教科书公式
  // 从主图的 K 线另算，不读脚本的输出；实体够高的那几根，副图里实体中心的像素是涨色（平均收 ≥ 平均开）或跌色，两种都要见到。
  await openAt(page, script(HEIKIN_ASHI_SCRIPT), PAINT_TIME)
  const probe = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const pane = chart.panes().find((item) => item.id === 's1')
      if (!pane) return null
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const context = canvas.getContext('2d')!
      const rows: { up: boolean; pixel: number[]; raw: boolean }[] = []
      let haOpen = Number.NaN
      let haClose = Number.NaN
      bars.forEach((bar, index) => {
        const close = (bar.open + bar.high + bar.low + bar.close) / 4
        const open = index === 0 ? (bar.open + bar.close) / 2 : (haOpen + haClose) / 2
        haOpen = open
        haClose = close
        if (index < Math.ceil(range.from) + 1 || index > Math.floor(range.to) - 1) return
        const top = chart.priceToCoordinate(open, 's1')!
        const bottom = chart.priceToCoordinate(close, 's1')!
        if (Math.abs(top - bottom) < 6) return
        const x = chart.logicalToCoordinate(index)
        const y = pane.top + (top + bottom) / 2
        rows.push({
          up: close >= open,
          raw: bar.close >= bar.open,
          pixel: Array.from(context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3)),
        })
      })
      const colors = chart.options().colors
      return { rows, colors: { up: colors.up, down: colors.down } }
    })
  await waitForColumns(page, 1)
  await expect.poll(async () => (await probe())?.rows.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(8)
  const seen = (await probe())!
  const want = { true: hexRgb(seen.colors.up), false: hexRgb(seen.colors.down) }
  const good = seen.rows.filter(({ up, pixel }) => near(pixel as Rgb, want[String(up) as 'true' | 'false'], 6))
  expect(good.length / seen.rows.length).toBeGreaterThan(0.9)
  expect(new Set(seen.rows.map(({ up }) => up)).size, '阳线阴线都要见到').toBe(2)
  // 平均 K 线跟原 K 线不是一回事：有的根平均的涨跌跟原 K 线相反，那一根的颜色按平均的来。
  expect(
    seen.rows.some(({ up, raw }) => up !== raw),
    '要有平均涨跌与原 K 线不同的根',
  ).toBe(true)
  // 用作开高低的隐藏槽不进图例。
  await expect(page.locator('.kc-legend.is-pane')).toContainText('Heikin Ashi')
  await expect(page.locator('.kc-legend.is-pane')).not.toContainText('HA ')
  await page.screenshot({ path: '.scratchpad/1145-ha.png' })
})
