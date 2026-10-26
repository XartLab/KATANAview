// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 价差成交量（#613）：模拟行情的成交带成交前的买一卖一，1 分钟蜡烛图上最后一根柱画最新的那一段：
// 有主动买时卖一那一档是绿底的格，有主动卖时买一那一档是红底的格。看用户看到的：那一档格子左右两边的像素是绿或红。

test('chart-spread-volumes', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'spreads', ref: 'spread-volumes', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50, undefined, {
    timeout: 20_000,
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const index = bars.length - 1
      const spreads = bars[index].spreads
      if (!spreads || spreads.length === 0) return 'no spreads'
      const at = spreads.length - 4
      const [bid, ask, sell, buy] = [spreads[at], spreads[at + 1], spreads[at + 2], spreads[at + 3]]
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const ctx = canvas.getContext('2d')!
      const x = chart.logicalToCoordinate(index)!
      const spacing = x - chart.logicalToCoordinate(index - 1)!
      // K 线也是这两种颜色：取格子左右两边靠里 2px 的地方（格宽是柱距减 2px，K 线实体比它窄），两边都得是底色。
      const edges = [x - spacing / 2 + 2, x + spacing / 2 - 2]
      const color = (price: number) => {
        const y = chart.priceToCoordinate(price)!
        const at = edges.map((edge) => {
          const [r, g, b] = ctx.getImageData(Math.round(edge * scale), Math.round(y * scale), 1, 1).data
          if (g > 180 && r < 130 && b < 140) return 'green'
          if (r > 230 && g < 120 && b < 120) return 'red'
          return 'none'
        })
        return at[0] === at[1] ? at[0] : 'none'
      }
      return [buy > 0 ? color(ask) === 'green' : true, sell > 0 ? color(bid) === 'red' : true].join()
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe('true,true')
  await expect(page.locator('.kc-legend').first()).toContainText('价差成交量')
})
