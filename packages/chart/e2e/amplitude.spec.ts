// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// 振幅副图（#2709）：录下的 BTCUSDT 1 分钟行情（e2e/fixtures/btcusdt-1m.ts）。按画布像素断言：
// 1. 品种有涨跌幅时在 1 ×、2 × 涨跌幅处画虚线（这里给 0.05%，量 2 × 那条 0.1%：1 分钟 K 的振幅够得到，线不撑轴也看得见），关掉参数线就没了；
// 2. 柱的颜色跟着图表的涨跌色：涨色给纯红、跌色给纯绿（红涨绿跌），收 ≥ 开那根的柱是红的。

type Probe = { lineOn: number; lineOff: number; upRed: boolean; red: number; green: number }

test('chart-amplitude 涨跌停参考线画在 2 × 涨跌幅处，柱跟着涨跌色', async ({ page }) => {
  await open(page, {
    precision: 2,
    colors: { up: '#ff0000', down: '#00ff00' },
    market: { priceLimitPercent: 0.05, timeZone: 'Asia/Shanghai', tradingSessions: [] },
  })
  const probe = await page.evaluate(async (): Promise<Probe> => {
    const chart = window.harness.chart!
    const canvas = document.querySelectorAll('canvas')[0]
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const g = canvas.getContext('2d')!
    const near = (data: Uint8ClampedArray, at: number, rgb: number[], tol: number) =>
      rgb.every((value, k) => Math.abs(data[at + k] - value) <= tol)
    // 参考线那一行里偏亮的灰（MUTED 压在深色底上）像素数。
    const lineRow = async (limitLine: boolean) => {
      chart.setStudies([{ id: 'amp', type: 'amplitude', inputs: { limitLine } }])
      await window.harness.frames(4)
      const pane = chart.panes().find((item) => item.id === 'amp')!
      const y = Math.round((pane.top + chart.priceToCoordinate(0.1, 'amp')!) * scale)
      let lit = 0
      for (const dy of [-1, 0, 1]) {
        const row = g.getImageData(
          0,
          y + dy,
          Math.round((canvas.getBoundingClientRect().width - pane.right) * scale * 0.9),
          1,
        ).data
        for (let at = 0; at < row.length; at += 4) if (row[at] > 70 && Math.abs(row[at] - row[at + 2]) < 40) lit++
      }
      return { lit, pane }
    }
    const off = await lineRow(false)
    const on = await lineRow(true)
    const { pane } = on
    const bars = window.harness.history
    const range = chart.visibleLogicalRange()!
    const last = Math.min(bars.length - 1, Math.floor(range.to))
    // 可见范围里振幅最大的一根涨柱：柱最高、最好取色。
    let best = -1
    for (let k = Math.ceil(range.from); k <= last; k++)
      if (bars[k].close >= bars[k].open && (best < 0 || bars[k].high - bars[k].low > bars[best].high - bars[best].low))
        best = k
    const x = Math.round(chart.logicalToCoordinate(best)! * scale)
    const half = ((bars[best].high - bars[best].low) / bars[best - 1].close) * 50
    const mid = Math.round((pane.top + chart.priceToCoordinate(half, 'amp')!) * scale)
    const pixel = g.getImageData(x, mid, 1, 1).data
    const all = g.getImageData(0, Math.round(pane.top * scale), canvas.width, Math.round(pane.height * scale)).data
    let red = 0
    let green = 0
    for (let at = 0; at < all.length; at += 4) {
      if (all[at] > 100 && all[at + 1] < 60 && all[at + 2] < 60) red++
      if (all[at + 1] > 100 && all[at] < 60 && all[at + 2] < 60) green++
    }
    return {
      lineOn: on.lit,
      lineOff: off.lit,
      upRed: near(pixel, 0, [pixel[0], 0, 0], 60) && pixel[0] > 100,
      red,
      green,
    }
  })
  expect(probe.lineOn).toBeGreaterThan(probe.lineOff + 60)
  expect(probe.upRed).toBe(true)
  expect(probe.red).toBeGreaterThan(50)
  expect(probe.green).toBeGreaterThan(50)
})
