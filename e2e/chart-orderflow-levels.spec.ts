// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 订单流指标第一批的最后三个（#105）：失衡比率、最大价位、成交速度。模拟行情 03:00 UTC。

test('chart-orderflow-ratio', async ({ page }) => {
  // 足迹不涂底色、不写数，失衡比率的倍数调到一万并忽略零值（没有失衡的格子），只剩数框：看得见的每根柱，Delta ≥ 0 的在最低价下面、
  // Delta < 0 的在最高价上面有一个实色的数框（取数框左边、字写不到的地方）。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: {
      timeframe: 'M1',
      chartType: 'footprint',
      footprintColors: 'none',
      footprintContent: 'none',
      pocHighlight: false,
      footprintValueArea: false,
    },
    layers: [{ id: 'ratio', ref: 'imbalance-ratio', hidden: false, params: { ratio: 10000, ignoreZero: true } }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const ctx = canvas.getContext('2d')!
      const scale = canvas.width / chart.element.clientWidth
      const main = chart.panes()[0]
      const spacing = chart.options().timeScale.barSpacing
      const is = (x: number, y: number, [r, g, b]: number[]) => {
        const [pr, pg, pb] = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        return Math.abs(pr - r) <= 2 && Math.abs(pg - g) <= 2 && Math.abs(pb - b) <= 2
      }
      let checked = 0
      for (
        let index = Math.max(0, Math.ceil(range.from));
        index <= Math.min(bars.length - 1, Math.floor(range.to));
        index++
      ) {
        const bar = bars[index]
        const x = chart.logicalToCoordinate(index) - spacing / 2 + 4
        let delta = 0
        for (let at = 0; at < bar.priceVolumes!.length; at += 5)
          delta += bar.priceVolumes![at + 3] - bar.priceVolumes![at + 4]
        const up = delta >= 0
        const edge = chart.priceToCoordinate(up ? bar.low : bar.high)!
        if (x < 0 || edge - 80 < 0 || edge + 80 > main.height) continue
        let found = false
        for (let dy = 0; dy <= 80 && !found; dy++)
          found = is(x, edge + (up ? dy : -dy), up ? [91, 211, 107] : [255, 90, 90])
        if (!found) return false
        checked++
      }
      return checked > 0
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe(true)
  await expectPanel(page, 'chart-orderflow-ratio.png')
})

test('chart-orderflow-ratio-merge', async ({ page }) => {
  // 照默认参数、价位合并 10 个最小价位（1 美元一档）时的样子：失衡的格子涂在足迹上，数框里是买卖失衡的档数。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { timeframe: 'M1', chartType: 'footprint', priceMerge: '10' },
    layers: [{ id: 'ratio', ref: 'imbalance-ratio', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await expect(page.locator('.kc-legend').first()).toContainText('失衡比率')
  await expectPanel(page, 'chart-orderflow-ratio-merge.png')
})

test('chart-orderflow-max-level', async ({ page }) => {
  // 15 分钟柱看得见今天全部的柱。今天成交量最大的那一档：图的右边有一条 300px 的蓝线（CornflowerBlue），价格轴上标着它。
  // 线只有 2px 粗，价格轴上的标签上下都是蓝的：那一行从第一个蓝点到「往上 5px 也是蓝的」（标签）之间，减去标签 6px 的尖角，是线长。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { timeframe: 'M15' },
    layers: [{ id: 'max', ref: 'maximum-levels', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const day = Math.floor(bars[bars.length - 1].time / 86_400_000) * 86_400_000
      const profile = new Map<number, { price: number; volume: number }>()
      for (const bar of bars) {
        if (bar.time < day) continue
        for (let at = 0; at < bar.priceVolumes!.length; at += 5) {
          const key = Math.round(bar.priceVolumes![at] * 10)
          const level = profile.get(key) ?? { price: bar.priceVolumes![at], volume: 0 }
          level.volume += bar.priceVolumes![at + 1]
          profile.set(key, level)
        }
      }
      const best = [...profile.values()].reduce((a, b) => (b.volume > a.volume ? b : a))
      const canvas = chart.screenshot()
      const ctx = canvas.getContext('2d')!
      const scale = canvas.width / chart.element.clientWidth
      const y = Math.round(chart.priceToCoordinate(best.price)! * scale)
      const row = ctx.getImageData(0, y, canvas.width, 1).data
      const above = ctx.getImageData(0, y - Math.round(5 * scale), canvas.width, 1).data
      const blue = (data: Uint8ClampedArray, x: number) =>
        Math.abs(data[x * 4] - 100) <= 3 && Math.abs(data[x * 4 + 1] - 149) <= 3 && Math.abs(data[x * 4 + 2] - 237) <= 3
      let start = -1
      let label = -1
      for (let x = 0; x < canvas.width && label < 0; x++) {
        if (start < 0 && blue(row, x)) start = x
        if (blue(row, x) && blue(above, x)) label = x
      }
      return start < 0 || label < 0 ? null : Math.round((label - start) / scale) - 6
    })
  await expect.poll(async () => Math.abs(((await sample()) ?? 0) - 300) <= 3, { timeout: 5_000 }).toBe(true)
  await expect(page.locator('.kc-legend').first()).toContainText('最大价位')
  await expectPanel(page, 'chart-orderflow-max-level.png')
})

test('chart-orderflow-speed', async ({ page }) => {
  // 成交速度在自己的副图：快过过滤线的柱是黄的、别的是青的；主图上同一根 K 线也涂黄（PaintBars）。
  // 取每根柱零线上方 2px（太矮的柱跳过），主图取 K 线实体（实体太矮的跳过）。
  await page.setViewportSize({ width: 680, height: 520 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 480,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'speed', ref: 'speed-of-tape', hidden: false }],
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0 &&
      window.panelHarness.chart()!.panes().length === 2,
    undefined,
    { timeout: 20_000 },
  )
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const ctx = canvas.getContext('2d')!
      const scale = canvas.width / chart.element.clientWidth
      const pane = chart.panes().find((item) => item.id === 'speed')!
      const color = (x: number, y: number) => {
        const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
        if (r > 230 && g > 230 && b < 40) return 'yellow'
        if (r < 40 && g > 230 && b > 230) return 'cyan'
        return null
      }
      const zero = pane.top + chart.priceToCoordinate(0, 'speed')!
      let fast = 0
      let slow = 0
      for (
        let index = Math.max(0, Math.ceil(range.from));
        index <= Math.min(bars.length - 1, Math.floor(range.to));
        index++
      ) {
        const x = chart.logicalToCoordinate(index)
        const column = color(x, zero - 2)
        if (column === null) continue
        if (column === 'yellow') fast++
        else slow++
        const bar = bars[index]
        const top = chart.priceToCoordinate(Math.max(bar.open, bar.close))!
        const bottom = chart.priceToCoordinate(Math.min(bar.open, bar.close))!
        if (bottom - top < 4) continue
        // 实体中线偏左一点、上下各让 1px，有黄的就算涂了（信号线会横穿实体）。
        let painted = false
        for (let y = top + 1; y <= bottom - 1 && !painted; y++) painted = color(x - 1, y) === 'yellow'
        if (painted !== (column === 'yellow')) return false
      }
      return fast > 0 && slow > 0
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe(true)
  await expect(page.locator('.kc-legend.is-pane')).toContainText('成交速度')
  await expectPanel(page, 'chart-orderflow-speed.png')
})
