// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 集群统计（#104）：模拟行情 03:00 UTC，1 分钟柱。图上有集群统计时时间柱也从逐笔建（要价位明细与最后一笔的时间），
// 图下多一格表格：每根柱一列，每项统计一行。

const ROWS = { ask: true, bid: true, delta: true, sessionDelta: true, volume: true, trades: true, duration: true }

/**
 * 记下画布上写过的字，和每个字最近一次写在哪一行（y）：十字线下的时间标签、表格的行名、指着一格时旁边的「行名 数」都是画在画布上的，
 * 截图比对有 0.1% 的容差，星期换个位置（差 284 像素）也能蒙混过去（#339）；去掉截图以后更要直接读写过的字。
 */
async function recordCanvasText(page: Page) {
  await page.addInitScript(() => {
    const written = new Set<string>()
    const rows: Record<string, number> = {}
    Object.assign(window, { canvasTexts: written, canvasRows: rows })
    const fillText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      written.add(text)
      rows[text] = y
      return fillText.call(this, text, x, y, maxWidth)
    }
  })
}

async function openClusters(page: Page, settings: Record<string, unknown>, params: Record<string, unknown> = ROWS) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 480,
    settings: { timeframe: 'M1', ...settings },
    layers: [{ id: 'cs', ref: 'cluster-statistics', hidden: false, params }],
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0 &&
      window.panelHarness.chart()!.panes().length === 2,
    undefined,
    { timeout: 20_000 },
  )
  // 数据一到、表格那一格一出来，图还要再画一遍才量好轴宽，可见范围与每根柱的横坐标跟着变（机器忙时比固定三帧晚，
  // 高负载下实测 30 次里有 5 次可见范围差了 1.75 根柱、悬停那一点的横坐标差 14px）：等画完再返回，后面按坐标指哪一格才指得准（#293）。
  await page.evaluate(() => window.panelHarness.settle())
}

test('chart-cluster-statistics', async ({ page }) => {
  await openClusters(page, { chartType: 'footprint' })
  // 看用户看到的：表格里 Delta 那一行，看得见的柱里 |Delta| 最大的那一格，按 Delta 的正负偏买方色（绿）或卖方色（红）。
  // 先等画完（字体到齐、重画两帧）：刚接上数据的那一帧表格可能还没画。
  await page.evaluate(() => window.panelHarness.settle())
  const seen = await page.evaluate(() => {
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
    const pane = chart.panes()[1]
    const rowHeight = pane.height / 7
    const x = chart.logicalToCoordinate(index) + 25
    const y = pane.top + rowHeight * 2.5
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const [r, g] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
    return { delta: deltas[index], r, g, lastTime: bars.every((bar) => bar.lastTime !== undefined) }
  })
  expect(seen.lastTime).toBe(true)
  // 最淡（10%）的绿格 g − r 约 11、红格 r − g 约 17；背景是 r − g = 1。
  if (seen.delta > 0) expect(seen.g - seen.r).toBeGreaterThan(5)
  else expect(seen.r - seen.g).toBeGreaterThan(5)
  // 表格那一格没有自己的图例（盖住行名），名字放在主图的图例里。
  await expect(page.locator('.kc-legend.is-pane')).toHaveCount(0)
  await expect(page.locator('.kc-legend').first()).toContainText('集群统计')
})

test('chart-cluster-statistics-candles', async ({ page }) => {
  // 蜡烛图上也能开：时间柱改从逐笔建（每根都有价位明细）；柱太窄不写数，指着一格在旁边显示「行名 数」；行名设成指着时才显示。
  // 面板比默认的视口高：指针要能移到图下面的表格上。
  await page.setViewportSize({ width: 680, height: 520 })
  await recordCanvasText(page)
  await openClusters(page, { chartType: 'candles' }, { ...ROWS, hideHeaders: true })
  const built = await page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .every((bar) => bar.priceVolumes !== undefined),
  )
  expect(built).toBe(true)
  const box = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const rect = chart.element.getBoundingClientRect()
    const pane = chart.panes()[1]
    return {
      x: rect.left + chart.logicalToCoordinate(chart.mainSeries().bars().length - 4),
      y: rect.top + pane.top + (pane.height / 7) * 2.5,
    }
  })
  await page.mouse.move(box.x, box.y)
  // 行名设成指着时才显示：指着 Delta 那一行，行名列出来（含 Delta），那一格旁边写「Delta  数」。
  const written = () => page.evaluate(() => [...(window as unknown as { canvasTexts: Set<string> }).canvasTexts])
  await expect
    .poll(async () => (await written()).filter((text) => /^Delta {2}-?[\d.]/.test(text)).length)
    .toBeGreaterThan(0)
  expect(await written()).toContain('Delta')
  // 星期写在日期前面（#294），不是日期后面；一根 1 分钟柱的十字线标签带时刻。
  // 十字线标签画在画布上，可能还没画：等。
  await expect.poll(written).toContain('周四 2026-10-08 02:57')
  expect(await written()).not.toContain('2026-10-08 周四 02:57')
})

test('chart-cluster-statistics-weekly', async ({ page }) => {
  // 周线的柱跨天，从逐笔建不了：先按 K 线算，角落说一句。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { timeframe: 'W' },
    layers: [{ id: 'cs', ref: 'cluster-statistics', hidden: false }],
  })
  await expect(page.locator('.kc-chart-badges')).toContainText('集群统计要逐笔，只到日线（W 的柱跨天）；先按 K 线算')
})

test('chart-cluster-statistics-reorder', async ({ page }) => {
  // #116：在左边的行名上按住拖，把 Volume 拖到最上面；松手后图层参数记下新的先后，表格按它画。
  await page.setViewportSize({ width: 680, height: 520 })
  await recordCanvasText(page)
  await openClusters(page, { chartType: 'footprint' }, { delta: true, sessionDelta: true, volume: true })
  const rowAt = (title: string) =>
    page.evaluate((key) => (window as unknown as { canvasRows: Record<string, number> }).canvasRows[key], title)
  // 拖之前：Delta、Session Delta、Volume 从上到下。
  await expect.poll(async () => (await rowAt('Delta')) < (await rowAt('Session Delta'))).toBe(true)
  expect(await rowAt('Session Delta')).toBeLessThan(await rowAt('Volume'))
  // 先让图表画完一帧（screenshot 会同步画一遍）：用户看得见表格时，拖行名的那一层已经量过行名列宽；
  // 机器很忙时测试可能比第一帧还快，按下去时还没量过。
  const at = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    chart.screenshot()
    const rect = chart.element.getBoundingClientRect()
    const pane = chart.panes()[1]
    return { x: rect.left + 20, top: rect.top + pane.top, height: pane.height }
  })
  await page.mouse.move(at.x, at.top + (at.height * 5) / 6)
  await page.mouse.down()
  await page.mouse.move(at.x, at.top + at.height / 2, { steps: 4 })
  await page.mouse.move(at.x, at.top + 4, { steps: 4 })
  await page.mouse.up()
  const actions = await page.evaluate(() => window.panelHarness.actions.filter((action) => action.type === 'layer'))
  expect(actions).toEqual([
    {
      type: 'layer',
      id: 'cs',
      params: { delta: true, sessionDelta: true, volume: true, rowOrder: 'volume,delta,sessionDelta' },
    },
  ])
  await page.mouse.move(0, 0)
  // 表格按新的先后重画：行名从上到下是 Volume、Delta、Session Delta。
  await expect
    .poll(
      async () =>
        (await rowAt('Volume')) < (await rowAt('Delta')) && (await rowAt('Delta')) < (await rowAt('Session Delta')),
    )
    .toBe(true)
})
