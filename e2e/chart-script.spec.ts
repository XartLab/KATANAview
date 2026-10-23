// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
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

async function open(page: Page, text: string) {
  await page.setViewportSize({ width: 680, height: 460 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    layers: [{ id: 's1', ref: 'script', hidden: false, script: text }],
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
