// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 成交量分布（#106）：模拟行情 03:00 UTC，价位合并 10 个最小价位（1 美元一档）。看用户看到的：POC 红线落在照价位明细
// 自己加出来的那一行的中线上（行数 24：一行几个最小价位 = 价格范围的档数 ÷ 24 向上取整，行从 0 价位对齐）。

/** 在页面里算：bars[from..to] 的 POC 那一行的中线价。 */
const pocScript = ({ from, to }: { from: number; to: number }) => {
  const chart = window.panelHarness.chart()!
  const bars = chart.mainSeries().bars()
  const tick = chart.options().footprint.tickSize!
  let high = -Infinity
  let low = Infinity
  for (let index = from; index <= to; index++) {
    high = Math.max(high, bars[index].high)
    low = Math.min(low, bars[index].low)
  }
  const group = Math.max(1, Math.ceil(Math.round((high - low) / tick + 1) / 24))
  const rows = new Map<number, number>()
  for (let index = from; index <= to; index++) {
    const levels = bars[index].priceVolumes!
    for (let at = 0; at < levels.length; at += 5) {
      const key = Math.floor(Math.round(levels[at] / tick) / group)
      rows.set(key, (rows.get(key) ?? 0) + levels[at + 1])
    }
  }
  let poc = NaN
  let max = -1
  for (const [key, volume] of [...rows].sort((a, b) => a[0] - b[0]))
    if (volume > max) {
      max = volume
      poc = key
    }
  return poc * group * tick + (group * tick - tick) / 2
}

/** 这一行（价格 price）上，x 从 left 到 right（CSS 像素）里红线占了几成；上下 6px 处的几成（应该没有）。 */
async function redShare(page: Page, price: number, left: number, right: number) {
  return page.evaluate(
    ({ price, left, right }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const ctx = canvas.getContext('2d')!
      const scale = canvas.width / chart.element.clientWidth
      const share = (y: number) => {
        const row = ctx.getImageData(
          Math.round(left * scale),
          Math.round(y * scale),
          Math.round((right - left) * scale),
          1,
        ).data
        let red = 0
        for (let at = 0; at < row.length; at += 4) if (row[at] > 200 && row[at + 1] < 50 && row[at + 2] < 50) red++
        return red / (row.length / 4)
      }
      const y = chart.priceToCoordinate(price)!
      return { on: share(y), off: Math.max(share(y - 6), share(y + 6)) }
    },
    { price, left, right },
  )
}

test('chart-volume-profile-visible', async ({ page }) => {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { timeframe: 'M1', priceMerge: '10' },
    layers: [{ id: 'vp', ref: 'volume-profile-visible', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const visible = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const range = chart.visibleLogicalRange()!
      return {
        from: Math.max(0, Math.floor(range.from + 0.5)),
        to: Math.min(chart.mainSeries().bars().length - 1, Math.ceil(range.to - 0.5)),
      }
    })
  const check = async () => {
    const { from, to } = await visible()
    const price = await page.evaluate(pocScript, { from, to })
    const { on, off } = await redShare(page, price, 4, 200)
    return on > 0.3 && off === 0
  }
  // POC 红线横贯整张图（左边也有），在 POC 那一行的中线上。
  await expect.poll(check, { timeout: 5_000 }).toBe(true)
  // 分布画在右边：贴着右边的那一段是蓝的（主动买）。
  const right = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const x = chart.logicalToCoordinate(chart.visibleLogicalRange()!.to) - 4
    let blue = 0
    for (let y = 0; y < chart.panes()[0].height; y += 2) {
      const [r, g, b] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      if (b > r + 40 && b > g) blue++
    }
    return blue
  })
  expect(right).toBeGreaterThan(10)
  await expectPanel(page, 'chart-volume-profile-visible.png')
  // 往回平移：可见范围变了，分布跟着重算，POC 落在新范围的那一行。
  await page.evaluate(() => window.panelHarness.chart()!.scrollBars(-90))
  await expect.poll(check, { timeout: 5_000 }).toBe(true)
})

test('chart-volume-profile-session', async ({ page }) => {
  // 加载两天：每个 UTC 日一个分布，从这一天第一根的左沿往右画，POC 线横贯这一天的柱。前一天的逐笔要建一阵子：
  // 经本机服务收：两天的逐笔按分钟一窗要约 2880 个请求（模拟行情的成交很密，单跑前 60 秒就收了约 900 MB 的帧），
  // 单跑 40～70 秒（进程内约 25 秒），并行加负载时再慢，所以给到三分钟。2026-10-16 在 2 核机器上量的。
  test.setTimeout(180_000)
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { timeframe: 'M15', loadDays: 2, priceMerge: '10' },
    layers: [{ id: 'vp', ref: 'volume-profile-tpo', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 20, undefined, {
    timeout: 150_000,
  })
  await page.evaluate(() => window.panelHarness.chart()!.fitContent())
  const days = await page.evaluate(() => {
    const bars = window.panelHarness.chart()!.mainSeries().bars()
    const out: [number, number][] = []
    bars.forEach((bar, index) => {
      if (index > 0 && Math.floor(bar.time / 86_400_000) === Math.floor(bars[index - 1].time / 86_400_000))
        out[out.length - 1][1] = index
      else out.push([index, index])
    })
    return out
  })
  expect(days.length).toBe(2)
  const check = async () => {
    for (const [from, to] of days) {
      const price = await page.evaluate(pocScript, { from, to })
      const [left, right] = await page.evaluate(
        ([from, to]) => {
          const chart = window.panelHarness.chart()!
          const half = chart.options().timeScale.barSpacing / 2
          return [chart.logicalToCoordinate(from) - half, chart.logicalToCoordinate(to) + half]
        },
        [from, to],
      )
      const { on, off } = await redShare(page, price, left + 2, right - 2)
      if (!(on > 0.3 && off === 0)) return false
    }
    return true
  }
  await expect.poll(check, { timeout: 5_000 }).toBe(true)
  await expectPanel(page, 'chart-volume-profile-session.png')
})
