// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 大单（#604）：模拟行情 1 分钟蜡烛图，柱从逐笔建。合并算法、最小量自动（每根柱按这根和之前一共 20 根里候选平均量的 5 倍，#1132）、不写量（圆心是实色）。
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
      // 候选：每根柱每档买卖不相等的（合并算法）；门槛是这根和之前一共 20 根里全部候选平均量的 5 倍（#1132）。
      const all: { index: number; price: number; volume: number }[] = []
      bars.forEach((bar, index) => {
        const rows = bar.priceVolumes
        if (!rows) return
        for (let at = 0; at < rows.length; at += 5) {
          if (rows[at + 3] !== rows[at + 4]) all.push({ index, price: rows[at], volume: rows[at + 1] })
        }
      })
      const threshold = (index: number) => {
        const window = all.filter((item) => item.index > index - 20 && item.index <= index)
        return (window.reduce((sum, item) => sum + item.volume, 0) / window.length) * 5
      }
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
        (item) => item.volume >= threshold(item.index) && inView(item) && item.price >= low && item.price <= high,
      )
      return { big: big.length, drawn: big.filter(colored).length }
    })
  await expect.poll(async () => (await sample()).big, { timeout: 10_000 }).toBeGreaterThan(0)
  const result = await sample()
  expect(result.drawn).toBe(result.big)
})

test('chart-big-trades-labels：两个相交的气泡，字都完整（先画完圆再写字，#1132）', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 520 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1000, height: 480, settings: { timeframe: 'M1' } })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 40, undefined, {
    timeout: 20_000,
  })
  // 宿主给的测试指标（StudySpec.def）在指定的两根上放气泡，写「27」「165」；两个圆心隔 24px 上下（比两段字的半宽加起来大，
  // 字不相交，不会被收起）。第一个直径 40，第二个直径是圆心距离的两倍（边正好到第一个圆心，两个圆大半相交）：先画大的，
  // 老画法下后画的小圆会盖住大圆里「165」的左半截。每种摆法截一张图：只放第一个、只放第二个、两个都放。
  // 单独放时字是哪些像素（深色字 #101418，在圆里面），两个都放时这些像素还得是字色：后画的圆盖住了前面的字就不是。
  const result = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const spacing = chart.logicalToCoordinate(bars.length - 9)! - chart.logicalToCoordinate(bars.length - 10)!
    const first = bars.length - 10
    const second = first + Math.max(1, Math.round(24 / spacing))
    const price = bars[first].close
    const bubble = (index: number, value: number, color: string, size: number) => ({ index, price, color, size, value })
    const one = bubble(first, 27, '#5bd36b', 40)
    const two = bubble(second, 165, '#ff5a5a', 2 * (second - first) * spacing)
    // 每张换一个 id：模型按 type、def.id 与参数认「没变就不重算」，同一个 id 会一直用第一次算的结果。
    let shots = 0
    const shot = (bubbles: ReturnType<typeof bubble>[]) => {
      const id = `bubbles-${shots++}`
      chart.setStudies([
        {
          id,
          type: id,
          def: {
            id,
            title: '气泡测试',
            short: '气泡',
            overlay: true,
            precision: null,
            inputs: [],
            compute: () => ({ plots: [], bands: [], levels: [], levelBands: [], marks: { bubbles } }),
          },
        },
      ])
      const canvas = chart.screenshot()
      return { g: canvas.getContext('2d')!, scale: canvas.width / chart.element.clientWidth }
    }
    // 字是深色（#101418）写在亮的圆上：比圆的底色暗得多的就是字（绿 #5bd36b、红 #ff5a5a 的 r + g + b 都在 400 以上，框在圆里面）。
    const dark = (data: Uint8ClampedArray, at: number) => data[at] + data[at + 1] + data[at + 2] < 300
    // 字在圆心那一块（左右 12px、上下 7px 以内）：单独画时的字像素，两个都画时还剩几成。
    const glyphs = (alone: ReturnType<typeof shot>, both: ReturnType<typeof shot>, index: number) => {
      const x = chart.logicalToCoordinate(index)! * alone.scale
      const y = chart.priceToCoordinate(price)! * alone.scale
      const box = [
        Math.round(x - 12 * alone.scale),
        Math.round(y - 7 * alone.scale),
        Math.round(24 * alone.scale),
        Math.round(14 * alone.scale),
      ] as const
      const a = alone.g.getImageData(...box).data
      const b = both.g.getImageData(...box).data
      let total = 0
      let kept = 0
      for (let at = 0; at < a.length; at += 4)
        if (dark(a, at)) {
          total++
          if (dark(b, at)) kept++
        }
      return { total, kept }
    }
    const onlyOne = shot([one])
    const onlyTwo = shot([two])
    const both = shot([one, two])
    return { spacing, gap: second - first, one: glyphs(onlyOne, both, first), two: glyphs(onlyTwo, both, second) }
  })
  // 两段字都画出来了（有像素），两个都放时一个像素都没被盖掉。
  expect(result.one.total).toBeGreaterThan(10)
  expect(result.two.total).toBeGreaterThan(10)
  expect(result.one.kept).toBe(result.one.total)
  expect(result.two.kept).toBe(result.two.total)
})
