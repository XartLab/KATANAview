// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { VSA_BETTER_VOLUME, vsaBetterVolume } from '../packages/chart/src/studies/vsa-better-volume'
import { SIM1, openPanel } from './support'

// VSA 优选成交量（#617）：模拟行情 1 分钟蜡烛图下面多一个副图，成交量柱按 VSA 规则上色。
// 看用户看到的：看得见的柱里每一根的柱体颜色，就是它算出来的那种颜色（蓝、黄、红、绿、品红、浅灰）。

test('chart-vsa-better-volume', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'vsa', ref: 'vsa-better-volume', hidden: false }],
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50 &&
      window.panelHarness.chart()!.panes().length === 2,
    undefined,
    { timeout: 20_000 },
  )
  // 颜色在测试里用同一份算法、拿页面上的柱子重算，再跟画布上的像素比（studyData 只带数值，不带每根柱的颜色）。
  const inputs = Object.fromEntries(VSA_BETTER_VOLUME.inputs.map((input) => [input.key, input.default]))
  const sample = async () => {
    const { bars, pixels } = await page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart
        .mainSeries()
        .bars()
        .map((bar) => ({ ...bar }))
      const range = chart.visibleLogicalRange()!
      const pane = chart.panes().find((item) => item.id === 'vsa')!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const ctx = canvas.getContext('2d')!
      // 柱体上取 1/3 与 2/3 两处，V4 平均线（1px）至多压住其中一处。
      const pixels: { index: number; rgb: number[][] }[] = []
      for (let index = Math.ceil(range.from) + 1; index < Math.min(Math.floor(range.to), bars.length) - 1; index++) {
        const top = pane.top + chart.priceToCoordinate(bars[index].volume, 'vsa')!
        const zero = pane.top + chart.priceToCoordinate(0, 'vsa')!
        if (zero - top < 6) continue
        const x = chart.logicalToCoordinate(index)!
        const at = (y: number) =>
          Array.from(ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3))
        pixels.push({ index, rgb: [at(top + (zero - top) / 3), at(top + ((zero - top) * 2) / 3)] })
      }
      return { bars, pixels }
    })
    const colors = vsaBetterVolume(bars, inputs).plots[0].colors!
    const parse = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
    const seen = new Set<string>()
    for (const { index, rgb } of pixels) {
      const expected = parse(colors[index]!)
      const near = (pixel: number[]) => pixel.reduce((sum, value, k) => sum + Math.abs(value - expected[k]), 0) <= 30
      if (!rgb.some(near)) return `bar ${index}: ${rgb.join(' / ')} vs ${colors[index]}`
      seen.add(colors[index]!)
    }
    return pixels.length > 20 && seen.size >= 2 ? 'ok' : `checked ${pixels.length}, colors ${[...seen]}`
  }
  await expect.poll(sample, { timeout: 5_000 }).toBe('ok')
  await expect(page.locator('.kc-legend').filter({ hasText: 'VSA 优选成交量' }).first()).toBeVisible()
})
