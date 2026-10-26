// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 大单（#604）：模拟行情 1 分钟蜡烛图，柱从逐笔建。合并算法、最小量自动（候选平均量的 5 倍）、不写量（圆心是实色）。
// 看用户看到的：在页面里从柱的价位明细找出该有气泡的那些（量到门槛的），每一个的圆心（或圆心旁 3px）像素都是涨色或跌色（红绿分明），
// 而不是背景。

test('chart-big-trades', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [
      {
        id: 'big-trades',
        ref: 'big-trades',
        hidden: false,
        params: { mode: 'cumulative', labels: false, minVolume: 0 },
      },
    ],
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
      // 候选：每根柱每档买卖不相等的（合并算法）；门槛是全部候选平均量的 5 倍。
      const all: { index: number; price: number; volume: number }[] = []
      bars.forEach((bar, index) => {
        const rows = bar.priceVolumes
        if (!rows) return
        for (let at = 0; at < rows.length; at += 5) {
          if (rows[at + 3] !== rows[at + 4]) all.push({ index, price: rows[at], volume: rows[at + 1] })
        }
      })
      const threshold = (all.reduce((sum, item) => sum + item.volume, 0) / all.length) * 5
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const colored = (item: { index: number; price: number }) => {
        const x = chart.logicalToCoordinate(item.index)!
        const y = chart.priceToCoordinate(item.price)!
        // 小气泡叠在上面时圆心可能正落在它描的背景色圈上：圆心与上下左右 3px 处有一个是涨跌色就算画了。
        return [
          [0, 0],
          [3, 0],
          [-3, 0],
          [0, 3],
          [0, -3],
        ].some(([dx, dy]) => {
          const [r, gr] = g.getImageData(Math.round((x + dx) * scale), Math.round((y + dy) * scale), 1, 1).data
          return Math.abs(r - gr) > 60
        })
      }
      const inView = (item: { index: number }) =>
        item.index >= Math.ceil(range.from) + 1 && item.index <= Math.floor(range.to) - 1
      // 标注不参与价格轴的缩放：只看价格落在看得见的 K 线高低范围里的。
      const shown = bars.filter((_, index) => index >= Math.ceil(range.from) && index <= Math.floor(range.to))
      const high = Math.max(...shown.map((bar) => bar.high))
      const low = Math.min(...shown.map((bar) => bar.low))
      const big = all.filter(
        (item) => item.volume >= threshold && inView(item) && item.price >= low && item.price <= high,
      )
      return { big: big.length, drawn: big.filter(colored).length }
    })
  await expect.poll(async () => (await sample()).big, { timeout: 10_000 }).toBeGreaterThan(0)
  const result = await sample()
  expect(result.drawn).toBe(result.big)
})
