// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { AO_DOWN, AO_SCRIPT, AO_UP, BOLLINGER_SCRIPT, RSI_SCRIPT } from '../src/analysis/script/golden-scripts'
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
