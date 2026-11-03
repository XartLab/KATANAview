// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { computeStudy, studyDef } from '../packages/chart/src/studies/registry'
import { SIM1, openPanel } from './support'

// 对齐表 2.28、2.49、2.54、2.73、2.78、2.101（#673）：吊灯止损、KAMA、线性回归、成交量百分比振荡、PMO、SMI。
// 用户的路径：图上按 / 打开指标库，搜英文原名，点那一行的名字加到图上；图例写指标名，画布上有这条线的颜色，且画在值上。
// 值用包里的 computeStudy 在测试这头对着页面里同一份 K 线算，只证明「画出来了、画在值上」；算法对不对由 momentum-stops.test.ts 的手算值管。

const CASES = [
  { ref: 'chandelier-exit', search: 'Chandelier Exit', name: '吊灯止损', legend: 'CE' },
  { ref: 'kama', search: 'KAMA', name: 'Kaufman 自适应移动平均线 KAMA', legend: 'KAMA' },
  { ref: 'linear-regression', search: 'Linear Regression', name: '线性回归通道', legend: 'LinReg' },
  { ref: 'volume-osc', search: 'Percentage Volume Oscillator', name: '成交量震荡指标 VO', legend: 'VO' },
  { ref: 'pmo', search: 'Price Momentum Oscillator', name: '价格动量震荡指标 PMO', legend: 'PMO' },
  { ref: 'smi', search: 'Stochastic Momentum Index', name: '随机动量指数 SMI（含 EMA 线）', legend: 'SMI' },
]

type Point = { index: number; price: number; color: string }

for (const item of CASES) {
  test(`indicator-tv-studies ${item.ref}`, async ({ page }) => {
    await page.setViewportSize({ width: 1240, height: 720 })
    await openPanel(page, {
      kind: 'chart',
      symbol: SIM1,
      width: 1200,
      height: 700,
      settings: { timeframe: 'M1' },
      layers: [],
    })
    await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
      timeout: 20_000,
    })
    await page.locator('.kc-chart-plot').focus()
    await page.keyboard.press('/')
    await page.getByRole('textbox', { name: '搜索指标' }).fill(item.search)
    await page
      .getByRole('option', { name: new RegExp(item.name.replace(/[()（）]/g, '.')) })
      .first()
      .click()
    await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.kc-legend').filter({ hasText: item.legend }).first()).toBeVisible()

    const overlay = studyDef(item.ref)!.overlay
    if (!overlay)
      await page.waitForFunction(() => window.panelHarness.chart()!.panes().length > 1, undefined, { timeout: 10_000 })
    const bars = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars())
    const output = computeStudy(studyDef(item.ref)!, bars)
    const range = await page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!)
    const first = Math.ceil(range.from) + 8
    const last = Math.min(bars.length - 3, Math.floor(range.to) - 3)
    const points: Point[] = []
    for (const plot of output.plots) {
      if (plot.kind !== 'line') continue
      for (let k = 0; k < 8; k++) {
        const index = first + Math.round(((last - first) * k) / 7)
        const value = plot.values[index]
        if (value !== null && value !== undefined) points.push({ index, price: value, color: plot.color })
      }
    }
    expect(points.length, '这个指标在可见范围里要有线上的值').toBeGreaterThan(6)

    const hits = (offset: number) =>
      page.evaluate(
        ({ points, offset, overlay }) => {
          const chart = window.panelHarness.chart()!
          const pane = overlay ? null : chart.panes().find((entry) => entry.id !== 'main')!
          const canvas = chart.screenshot()
          const scale = canvas.width / chart.element.clientWidth
          const g = canvas.getContext('2d')!
          const parse = (color: string) => {
            const probe = document.createElement('canvas').getContext('2d')!
            probe.fillStyle = '#000'
            probe.fillStyle = color
            probe.fillRect(0, 0, 1, 1)
            return [...probe.getImageData(0, 0, 1, 1).data]
          }
          return points.map((point) => {
            const x = Math.round(chart.logicalToCoordinate(point.index)! * scale)
            const y = Math.round(
              (pane
                ? chart.priceToCoordinate(point.price, pane.id)! + pane.top + offset
                : chart.priceToCoordinate(point.price)! + offset) * scale,
            )
            const want = parse(point.color)
            const box = g.getImageData(x - 3, y - 3, 7, 7).data
            let best = 255
            for (let p = 0; p < box.length; p += 4)
              best = Math.min(
                best,
                Math.max(Math.abs(box[p] - want[0]), Math.abs(box[p + 1] - want[1]), Math.abs(box[p + 2] - want[2])),
              )
            return best < 40
          })
        },
        { points, offset, overlay },
      )
    await expect
      .poll(async () => (await hits(0)).filter(Boolean).length / points.length, { timeout: 5_000 })
      .toBeGreaterThan(0.7)
    const off = (await hits(40)).filter(Boolean).length / points.length
    expect(off, '离线 40px 的地方不应该是线的颜色').toBeLessThan(0.3)
  })
}
