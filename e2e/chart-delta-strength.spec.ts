// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// Delta 强度（#611）：模拟行情 1 分钟蜡烛图，柱从逐笔建。默认的 90%–98% 在模拟行情上太窄，用放宽的 50%–99%。
// 按 ATAS 的条件在页面里从柱上找出该有点的柱：正 Delta 的在最低价下方画涨色点、负 Delta 的在最高价上方画跌色点；
// 看用户看到的：该有点的那根外侧（最低价下方 / 最高价上方 14px 内）有对应颜色的像素，没被选中的柱外侧没有。

test('chart-delta-strength', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'delta-strength', ref: 'delta-strength', hidden: false, params: { min: 50, max: 99 } }],
  })
  await page.waitForFunction(
    () => (window.panelHarness.chart()?.mainSeries().bars() ?? []).some((bar) => bar.priceVolumes !== undefined),
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const UP = [0x5b, 0xd3, 0x6b]
      const DOWN = [0xff, 0x5a, 0x5a]
      const near = (data: Uint8ClampedArray, at: number, color: number[]) =>
        Math.abs(data[at] - color[0]) + Math.abs(data[at + 1] - color[1]) + Math.abs(data[at + 2] - color[2]) < 30
      // 柱中线上 from..to（CSS 像素，纵向）里有没有这个颜色的像素。
      const has = (x: number, from: number, to: number, color: number[]) => {
        const left = Math.round(x * scale)
        const top = Math.round(from * scale)
        const width = 1
        const height = Math.max(1, Math.round((to - from) * scale))
        const data = g.getImageData(left, top, width, height).data
        for (let at = 0; at < data.length; at += 4) if (near(data, at, color)) return true
        return false
      }
      const seen: { kind: 'up' | 'down' | 'none'; ok: boolean }[] = []
      for (let k = Math.ceil(range.from); k <= Math.min(bars.length - 1, Math.floor(range.to) - 1); k++) {
        const bar = bars[k]
        if (!bar.priceVolumes || bar.maxDelta === undefined || bar.minDelta === undefined) continue
        let delta = 0
        for (let at = 0; at < bar.priceVolumes.length; at += 5)
          delta += bar.priceVolumes[at + 3] - bar.priceVolumes[at + 4]
        const pos = delta > 0 && bar.maxDelta > 0 && delta >= bar.maxDelta * 0.5 && delta <= bar.maxDelta * 0.99
        const neg = delta < 0 && bar.minDelta < 0 && delta <= bar.minDelta * 0.5 && delta >= bar.minDelta * 0.99
        const x = chart.logicalToCoordinate(k)!
        const lowY = chart.priceToCoordinate(bar.low)!
        const highY = chart.priceToCoordinate(bar.high)!
        const belowUp = has(x, lowY + 2, lowY + 14, UP)
        const aboveDown = has(x, highY - 14, highY - 2, DOWN)
        if (pos) seen.push({ kind: 'up', ok: belowUp })
        else if (neg) seen.push({ kind: 'down', ok: aboveDown })
        else seen.push({ kind: 'none', ok: !belowUp && !aboveDown })
      }
      return seen
    })
  // 两种点都出现过，不会因为一个都没有而空过
  await expect
    .poll(async () => (await sample()).filter((item) => item.kind === 'up').length, { timeout: 5_000 })
    .toBeGreaterThan(0)
  await expect
    .poll(async () => (await sample()).filter((item) => item.kind === 'down').length, { timeout: 5_000 })
    .toBeGreaterThan(0)
  await expect.poll(async () => (await sample()).every((item) => item.ok), { timeout: 5_000 }).toBe(true)
})
