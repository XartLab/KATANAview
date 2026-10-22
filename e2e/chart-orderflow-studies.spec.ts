// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 订单流指标第一批（#105）：模拟行情 03:00 UTC，1 分钟蜡烛图。Delta、CVD、Bid Ask、量差柱、每笔成交量要逐笔，
// 图上有它们时时间柱也从逐笔建；Delta 画成蜡烛（开 0、收 Delta、高低为柱内 Delta 的最高最低）。

const LAYERS = ['delta', 'cvd', 'bid-ask', 'ask-bid-volume-difference', 'volume-per-trade'].map((ref) => ({
  id: ref,
  ref,
  hidden: false,
}))

test('chart-orderflow-studies', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: LAYERS,
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0 &&
      window.panelHarness.chart()!.panes().length === 6,
    undefined,
    { timeout: 20_000 },
  )
  // 看用户看到的：Delta 那一格里，看得见的柱中 |Delta| 最大的那根蜡烛，实体中段的颜色跟 Delta 的正负对得上。
  // 副图的价格轴接上数据后会缓动一会儿，等它停下再看（取样对上为止）。
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const deltas = bars.map((bar) => {
        let delta = 0
        for (let at = 0; at < bar.priceVolumes!.length; at += 5)
          delta += bar.priceVolumes![at + 3] - bar.priceVolumes![at + 4]
        return delta
      })
      let index = Math.max(0, Math.ceil(range.from))
      for (let k = index; k <= Math.min(bars.length - 1, Math.floor(range.to)); k++)
        if (Math.abs(deltas[k]) > Math.abs(deltas[index])) index = k
      const pane = chart.panes().find((item) => item.id === 'delta')!
      const x = chart.logicalToCoordinate(index)
      const y = pane.top + chart.priceToCoordinate(deltas[index] / 2, 'delta')!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const [r, g] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      // 涨色偏绿、跌色偏红，差得开。
      return bars.every((bar) => bar.priceVolumes !== undefined) && (deltas[index] > 0 ? g - r > 60 : r - g > 60)
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe(true)
  // 每个副图左上角是自己的图例：只写名字（样式、过滤、会话不写）。
  await expect(page.locator('.kc-legend.is-pane')).toHaveCount(5)
  const names = await page
    .locator('.kc-legend.is-pane')
    .evaluateAll((items) => items.map((item) => item.textContent!.split(/[\d−-]/)[0].trim()))
  expect(names).toEqual(['Delta', 'CVD', 'Bid Ask', '量差柱', '每笔量'])
  await expectPanel(page, 'chart-orderflow-studies.png')
})
