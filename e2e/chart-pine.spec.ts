// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// Pine 指标（#2151）：Worker 里的 Pine 引擎（wasm）把脚本算出的 plot、水平线、标记、背景色画到图上。
// 看用户看到的：线所在的像素是脚本里写的颜色、标记在 K 线下面、背景色把整根柱的竖条染了、写错的脚本在图例里写第几行什么原因。
// 值用图表的 studyData 读（页面里同一份 K 线、同一次计算的原值），颜色是脚本里写死的，所以这里证明的是「引擎的输出真的画到了图上」。

const GREEN = [0, 255, 0] as const
const CYAN = [0, 255, 255] as const
const YELLOW = [255, 255, 0] as const

const OVERLAY = [
  '//@version=6',
  'indicator("自写 Pine", overlay = true)',
  'ma = ta.sma(close, 10)',
  'plot(ma, "均线", color = #00ff00, linewidth = 2)',
  'plotshape(ta.crossover(close, ma), "上穿", style = shape.triangleup, location = location.belowbar, color = #ffff00, size = size.large)',
  'bgcolor(close > open ? color.new(#ff00ff, 70) : na)',
  '',
].join('\n')

const PANE = [
  '//@version=6',
  'indicator("自写 Pine 副图")',
  'rsi = ta.rsi(close, 14)',
  'plot(rsi, "RSI", color = #ff9900)',
  'hline(50, "中线", color = #00ffff)',
  '',
].join('\n')

async function open(
  page: Page,
  layers: { id: string; script: string; params?: Record<string, unknown> }[],
  peer?: { kind: string; symbol: string | null },
) {
  await page.setViewportSize({ width: 880, height: 640 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 840,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: layers.map((layer) => ({ ref: 'pine', hidden: false, ...layer })),
    ...(peer ? { peer } : {}),
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
    timeout: 20_000,
  })
}

/** 这一层的某条线有值了（第一次要取 wasm 并编译，给足时间）。 */
const drawn = (page: Page, id: string) =>
  page.waitForFunction(
    (layer) =>
      window.panelHarness
        .chart()!
        .studyData()
        .some((study) => study.id === layer && study.plots.some((plot) => plot.values.some((v) => v !== null))),
    id,
    { timeout: 30_000 },
  )

type Sample = { index: number; price: number }

/** 看得见的范围里均匀取 count 根上这条线有值的点。 */
const samples = (page: Page, id: string, title: string, count = 12) =>
  page.evaluate(
    ({ id, title, count }) => {
      const chart = window.panelHarness.chart()!
      const plot = chart
        .studyData()
        .find((study) => study.id === id)!
        .plots.find((item) => item.title === title)!
      const range = chart.visibleLogicalRange()!
      const first = Math.ceil(range.from) + 3
      const last = Math.floor(range.to) - 3
      const points: Sample[] = []
      for (let k = 0; k < count; k++) {
        const index = first + Math.round(((last - first) * k) / (count - 1))
        const value = plot.values[index]
        if (value !== null && value !== undefined) points.push({ index, price: value })
      }
      return points
    },
    { id, title, count },
  )

/** 这些点（K 线序号 + 价格）所在的像素附近有没有 color（每通道差在 40 以内）。pane 是副图 id，没给是主图；offset 是往下挪几个 CSS 像素（对照用）。 */
const hits = (page: Page, points: Sample[], color: readonly number[], pane: string | null, offset = 0) =>
  page.evaluate(
    ({ points, color, pane, offset }) => {
      const chart = window.panelHarness.chart()!
      const info = pane ? chart.panes().find((entry) => entry.id === pane)! : null
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      return points.map((point) => {
        const x = Math.round(chart.logicalToCoordinate(point.index)! * scale)
        const y = Math.round(
          (info
            ? chart.priceToCoordinate(point.price, info.id)! + info.top + offset
            : chart.priceToCoordinate(point.price)! + offset) * scale,
        )
        const box = g.getImageData(x - 3, y - 3, 7, 7).data
        let best = 255
        for (let at = 0; at < box.length; at += 4)
          best = Math.min(
            best,
            Math.max(Math.abs(box[at] - color[0]), Math.abs(box[at + 1] - color[1]), Math.abs(box[at + 2] - color[2])),
          )
        return best < 40
      })
    },
    { points, color: [...color], pane, offset },
  )

/** 图例里名字含 text 的那一块（主图一块、每个副图各一块）。 */
const legend = (page: Page, text: string) => page.locator('.kc-legend').filter({ hasText: text }).first()

const ratio = (list: boolean[]) => list.filter(Boolean).length / Math.max(1, list.length)

test('chart-pine-overlay：线、标记、背景色画在主图上', async ({ page }) => {
  await open(page, [{ id: 'p1', script: OVERLAY }])
  await drawn(page, 'p1')
  await expect(legend(page, '自写 Pine')).toBeVisible()

  // 线：均线的值所在的像素是绿的，离线 40px 的地方不是。
  const line = await samples(page, 'p1', '均线')
  expect(line.length, '均线在可见范围里要有值').toBeGreaterThan(8)
  await expect.poll(async () => ratio(await hits(page, line, GREEN, null)), { timeout: 5_000 }).toBeGreaterThan(0.7)
  expect(ratio(await hits(page, line, GREEN, null, 40)), '离线 40px 的地方不该是线的颜色').toBeLessThan(0.3)

  // 标记：上穿的那一根，K 线低点下面有黄色三角（引擎交回的是 bar 序号；这里按定义自己找上穿的根）。
  const crosses = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const ma = chart
      .studyData()
      .find((study) => study.id === 'p1')!
      .plots.find((plot) => plot.title === '均线')!.values
    const range = chart.visibleLogicalRange()!
    const out: { index: number; price: number }[] = []
    for (
      let index = Math.max(11, Math.ceil(range.from) + 2);
      index < Math.min(bars.length, Math.floor(range.to) - 2);
      index++
    ) {
      const now = ma[index]
      const before = ma[index - 1]
      if (now === null || before === null) continue
      if (bars[index].close > now && bars[index - 1].close <= before) out.push({ index, price: bars[index].low })
    }
    return out
  })
  expect(crosses.length, '可见范围里要有上穿').toBeGreaterThan(1)
  // 三角画在低点下方：往下找 4 到 30 个 CSS 像素之间有没有黄色。
  const below = await page.evaluate(
    ({ crosses, color }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      return crosses.map((point) => {
        const x = Math.round(chart.logicalToCoordinate(point.index)! * scale)
        const y0 = Math.round((chart.priceToCoordinate(point.price)! + 2) * scale)
        const box = g.getImageData(x - 6, y0, 13, Math.round(30 * scale)).data
        for (let at = 0; at < box.length; at += 4)
          if (
            Math.abs(box[at] - color[0]) < 40 &&
            Math.abs(box[at + 1] - color[1]) < 40 &&
            Math.abs(box[at + 2] - color[2]) < 40
          )
            return true
        return false
      })
    },
    { crosses, color: [...YELLOW] },
  )
  expect(ratio(below), '上穿的那一根低点下面要有黄色三角').toBeGreaterThan(0.8)
  // 没上穿的根下面没有黄色：随便取可见范围里不是上穿的几根。
  const others = await page.evaluate(
    ({ crosses, color }) => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const skip = new Set(crosses.map((point) => point.index))
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      let yellow = 0
      let tried = 0
      for (let index = Math.ceil(range.from) + 3; index < Math.min(bars.length, Math.floor(range.to) - 3); index += 3) {
        if (skip.has(index) || skip.has(index - 1) || skip.has(index + 1)) continue
        const x = Math.round(chart.logicalToCoordinate(index)! * scale)
        const y0 = Math.round((chart.priceToCoordinate(bars[index].low)! + 2) * scale)
        const box = g.getImageData(x - 3, y0, 7, Math.round(30 * scale)).data
        tried++
        for (let at = 0; at < box.length; at += 4)
          if (
            Math.abs(box[at] - color[0]) < 40 &&
            Math.abs(box[at + 1] - color[1]) < 40 &&
            Math.abs(box[at + 2] - color[2]) < 40
          ) {
            yellow++
            break
          }
      }
      return { yellow, tried }
    },
    { crosses, color: [...YELLOW] },
  )
  expect(others.tried).toBeGreaterThan(10)
  expect(others.yellow / others.tried, '不是上穿的根下面不该有黄色').toBeLessThan(0.15)

  // 背景色：收涨的柱整根竖条染了洋红（color.new(#ff00ff, 70)），收跌的没有；在图的最上面一排取（那里没有 K 线）。
  const tint = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()!
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const g = canvas.getContext('2d')!
    const sum = { up: [0, 0, 0, 0], down: [0, 0, 0, 0] }
    for (let index = Math.ceil(range.from) + 3; index < Math.min(bars.length, Math.floor(range.to) - 3); index++) {
      const x = Math.round(chart.logicalToCoordinate(index)! * scale)
      const pixel = g.getImageData(x, Math.round(6 * scale), 1, 1).data
      const bucket = sum[bars[index].close > bars[index].open ? 'up' : 'down']
      bucket[0] += pixel[0]
      bucket[1] += pixel[1]
      bucket[2] += pixel[2]
      bucket[3] += 1
    }
    const mean = (bucket: number[]) => bucket.slice(0, 3).map((value) => value / Math.max(1, bucket[3]))
    return { up: mean(sum.up), down: mean(sum.down), upCount: sum.up[3], downCount: sum.down[3] }
  })
  expect(tint.upCount).toBeGreaterThan(20)
  expect(tint.downCount).toBeGreaterThan(20)
  // 洋红 = 红 + 蓝多、绿少：收涨的柱上红与蓝比收跌的高，绿不高。
  expect(tint.up[0] - tint.down[0]).toBeGreaterThan(12)
  expect(tint.up[2] - tint.down[2]).toBeGreaterThan(12)
  expect(tint.up[1] - tint.down[1]).toBeLessThan(6)
})

test('chart-pine-pane：副图里的线与水平线', async ({ page }) => {
  await open(page, [{ id: 'p2', script: PANE }])
  await drawn(page, 'p2')
  await expect(legend(page, '自写 Pine 副图')).toBeVisible()
  await page.waitForFunction(() =>
    window.panelHarness
      .chart()!
      .panes()
      .some((pane) => pane.id === 'p2'),
  )
  const line = await samples(page, 'p2', 'RSI')
  expect(line.length).toBeGreaterThan(8)
  await expect
    .poll(async () => ratio(await hits(page, line, [255, 153, 0], 'p2')), { timeout: 5_000 })
    .toBeGreaterThan(0.7)
  expect(ratio(await hits(page, line, [255, 153, 0], 'p2', 40))).toBeLessThan(0.3)
  // 水平线：价格 50 那一行，一排点都是青色。
  const row = line.map((point) => ({ index: point.index, price: 50 }))
  expect(ratio(await hits(page, row, CYAN, 'p2'))).toBeGreaterThan(0.8)
  expect(ratio(await hits(page, row, CYAN, 'p2', 30))).toBeLessThan(0.3)
})

test('chart-pine-invalid：写错的脚本在图例里写第几行和原因，不画', async ({ page }) => {
  await open(page, [{ id: 'p3', script: '//@version=6\nindicator("错的")\nplot(ta.nope(close))\n' }])
  const note = legend(page, '错的')
  await expect(note).toContainText('第 3 行', { timeout: 30_000 })
  await expect(note).toContainText('ta.nope')
  // 上游的产品名没有漏出来。
  await expect(note).not.toContainText(/degenview/i)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.panelHarness
            .chart()!
            .studyData()
            .find((item) => item.id === 'p3')?.plots ?? [],
      ),
    )
    .toEqual([])
})

test('chart-pine-input：图层存的参数传给脚本，线的起点跟着变', async ({ page }) => {
  // 图层存的参数是 n = 40（脚本里默认 10）：第一次算时参数表还没交回，按默认算；参数表到了再按 40 重算。
  // 最后第一个有值的是第 40 根（序号 39），不是默认的第 10 根（序号 9）。
  await open(page, [
    {
      id: 'p4',
      script:
        '//@version=6\nindicator("均线", overlay = true)\nn = input.int(10, "长度", minval = 1)\nplot(ta.sma(close, n), "MA")\n',
      params: { n: 40 },
    },
  ])
  await drawn(page, 'p4')
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const values = window.panelHarness
            .chart()!
            .studyData()
            .find((item) => item.id === 'p4')!.plots[0].values
          return values.findIndex((value) => value !== null)
        }),
      { timeout: 15_000 },
    )
    .toBe(39)
})

test('chart-pine-timeframe：换周期重算', async ({ page }) => {
  await open(page, [{ id: 'p1', script: OVERLAY }])
  await drawn(page, 'p1')
  const length = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      // 换了周期、新一段 K 线的结果还没算回来时指标是空的（旧结果的位置对不上，不画）。
      const plot = chart
        .studyData()
        .find((item) => item.id === 'p1')
        ?.plots.find((item) => item.title === '均线')
      const bars = chart.mainSeries().bars()
      return { plot: plot?.values.length ?? 0, bars: bars.length, step: bars[1].time - bars[0].time }
    })
  const first = await length()
  expect(first.plot).toBe(first.bars)
  expect(first.step).toBe(60_000)
  await page.evaluate(() => window.panelHarness.settings({ timeframe: 'M5' }))
  await expect
    .poll(
      async () => {
        const now = await length()
        return now.step === 300_000 && now.plot === now.bars
      },
      { timeout: 20_000 },
    )
    .toBe(true)
})

// 用户的路径：图上按 / 打开指标库，搜名字，点带「Pine」的那一行（同名的 JS 内置指标也在列表里，不带 Pine），加到图上，线画出来。
const BLUE = [33, 150, 243] as const // Pine 的 color.blue（#2196f3）

for (const item of [
  // 通道线是阶梯的（一格一格跳）、又被 K 线盖住一部分，命中的比例比平滑的线低。
  { search: '唐奇安', name: /唐奇安通道（Pine）/, plot: 'Upper', overlay: true, min: 0.4 },
  { search: 'MACD', name: /MACD（Pine）/, plot: 'MACD', overlay: false, min: 0.7 },
]) {
  test(`chart-pine-bundled ${item.plot}：从指标库加自带的 Pine 指标`, async ({ page }) => {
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
    const rows = page.getByRole('option')
    // 两个版本并存：JS 内置的与 Pine 的，都在结果里。
    await expect.poll(() => rows.count()).toBeGreaterThan(1)
    await rows.filter({ hasText: item.name }).first().click()
    await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
    await page.keyboard.press('Escape')

    const id = await page
      .waitForFunction(
        (plot) =>
          window.panelHarness
            .chart()!
            .studyData()
            .find((study) => study.plots.some((p) => p.title === plot && p.values.some((v) => v !== null)))?.id ?? null,
        item.plot,
        { timeout: 30_000 },
      )
      .then((handle) => handle.jsonValue() as Promise<string>)
    if (!item.overlay)
      await page.waitForFunction(
        (pane) =>
          window.panelHarness
            .chart()!
            .panes()
            .some((entry) => entry.id === pane),
        id,
      )
    const line = await samples(page, id, item.plot)
    expect(line.length).toBeGreaterThan(8)
    await expect
      .poll(async () => ratio(await hits(page, line, BLUE, item.overlay ? null : id)), { timeout: 5_000 })
      .toBeGreaterThan(item.min)
    expect(ratio(await hits(page, line, BLUE, item.overlay ? null : id, 40))).toBeLessThan(0.3)
  })
}

// 策略回测（#2151 第 2 步）：Pine 的 strategy() 脚本在图上回测，回测面板出报告。
// 期望值不读脚本与引擎的输出：页面里按定义另算——SMA(9) 上穿 SMA(21) 进多、下穿平仓，市价单在下一根开盘成交，
// 数量 1、无手续费，最后一根的信号不成交——只读图上的 K 线。
const STRATEGY = [
  '//@version=6',
  'strategy("均线交叉", overlay = true, initial_capital = 100000)',
  'fast = ta.sma(close, 9)',
  'slow = ta.sma(close, 21)',
  'if ta.crossover(fast, slow)',
  '    strategy.entry("L", strategy.long)',
  'if ta.crossunder(fast, slow)',
  '    strategy.close("L")',
  '',
].join('\n')

test('chart-pine-strategy：回测面板的笔数与净利润跟按定义另算的一致', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1000, height: 1200 })
  await open(page, [{ id: 's1', script: STRATEGY }], { kind: 'backtest', symbol: null })
  const report = page.locator('#pane2')
  await expect(report.locator('[data-metric="tradeCount"]')).toBeVisible({ timeout: 45_000 })
  const want = await page.evaluate(() => {
    const average = (values: number[], length: number, at: number) =>
      at < length - 1 ? null : values.slice(at - length + 1, at + 1).reduce((a, b) => a + b, 0) / length
    const bars = window.panelHarness.chart()!.mainSeries().bars()
    const close = bars.map((bar) => bar.close)
    let holding = false
    const trades: { entry: number; exit: number | null }[] = []
    for (let index = 1; index + 1 < bars.length; index++) {
      const [f0, s0, f1, s1] = [
        average(close, 9, index - 1),
        average(close, 21, index - 1),
        average(close, 9, index),
        average(close, 21, index),
      ]
      if (f0 === null || s0 === null || f1 === null || s1 === null) continue
      if (!holding && f0 <= s0 && f1 > s1) {
        holding = true
        trades.push({ entry: index + 1, exit: null })
      } else if (holding && f0 >= s0 && f1 < s1) {
        holding = false
        trades[trades.length - 1].exit = index + 1
      }
    }
    const closed = trades.filter((trade) => trade.exit !== null)
    let net = 0
    for (const trade of closed) net += bars[trade.exit!].open - bars[trade.entry].open
    return { count: closed.length, net: net > 0 ? `+${net.toFixed(2)}` : net.toFixed(2) }
  })
  expect(want.count, '样本里要有已平的交易').toBeGreaterThan(0)
  await expect(report.locator('[data-metric="tradeCount"]')).toHaveText(new RegExp(`^交易笔数${want.count}未平`))
  await expect(report.locator('[data-metric="netProfit"]')).toHaveText(
    new RegExp(`^净利润${want.net.replace(/[+.]/g, (char) => `\\${char}`)}`),
  )
  await report.getByRole('button', { name: '交易列表' }).click()
  const rows = report.getByRole('table', { name: '交易列表' }).getByRole('row')
  await expect.poll(async () => (await rows.count()) - 1).toBeGreaterThanOrEqual(want.count)
})
