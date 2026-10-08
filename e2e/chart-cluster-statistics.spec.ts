import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 集群统计（#104）：模拟行情 03:00 UTC，1 分钟柱。图上有集群统计时时间柱也从逐笔建（要价位明细与最后一笔的时间），
// 图下多一格表格：每根柱一列，每项统计一行。

const ROWS = { ask: true, bid: true, delta: true, sessionDelta: true, volume: true, trades: true, duration: true }

async function openClusters(page: Page, settings: Record<string, unknown>, params: Record<string, unknown> = ROWS) {
  await openPanel(page, {
    kind: 'chart', symbol: SIM1, width: 640, height: 480, settings: { timeframe: 'M1', ...settings },
    layers: [{ id: 'cs', ref: 'cluster-statistics', hidden: false, params }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.bars().length ?? 0) > 0 && window.panelHarness.chart()!.panes().length === 2, undefined, { timeout: 20_000 })
  await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve)) })
}

test('chart-cluster-statistics', async ({ page }) => {
  await openClusters(page, { chartType: 'footprint' })
  // 看用户看到的：表格里 Delta 那一行，最新一根的格子按这根的 Delta 正负上色（买方色偏绿、卖方色偏红）。
  const seen = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.bars()
    const last = bars[bars.length - 1]
    let buy = 0
    let sell = 0
    for (let at = 0; at < last.priceVolumes!.length; at += 5) { buy += last.priceVolumes![at + 3]; sell += last.priceVolumes![at + 4] }
    const pane = chart.panes()[1]
    const rowHeight = pane.height / 7
    const x = chart.logicalToCoordinate(bars.length - 1) + 25
    const y = pane.top + rowHeight * 2.5
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const [r, g] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
    return { delta: buy - sell, r, g, lastTime: last.lastTime !== undefined }
  })
  expect(seen.lastTime).toBe(true)
  if (seen.delta > 0) expect(seen.g).toBeGreaterThan(seen.r)
  else expect(seen.r).toBeGreaterThan(seen.g)
  // 表格那一格没有自己的图例（盖住行名），名字放在主图的图例里。
  await expect(page.locator('.kc-legend.is-pane')).toHaveCount(0)
  await expect(page.locator('.kc-legend').first()).toContainText('集群统计')
  await expectPanel(page, 'chart-cluster-statistics.png')
})

test('chart-cluster-statistics-candles', async ({ page }) => {
  // 蜡烛图上也能开：时间柱改从逐笔建（每根都有价位明细）；柱太窄不写数，指着一格在旁边显示「行名 数」；行名设成指着时才显示。
  // 面板比默认的视口高：指针要能移到图下面的表格上。
  await page.setViewportSize({ width: 680, height: 520 })
  await openClusters(page, { chartType: 'candles' }, { ...ROWS, hideHeaders: true })
  const built = await page.evaluate(() => window.panelHarness.chart()!.bars().every((bar) => bar.priceVolumes !== undefined))
  expect(built).toBe(true)
  const box = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const rect = chart.element.getBoundingClientRect()
    const pane = chart.panes()[1]
    return { x: rect.left + chart.logicalToCoordinate(chart.bars().length - 4), y: rect.top + pane.top + (pane.height / 7) * 2.5 }
  })
  await page.mouse.move(box.x, box.y)
  await expectPanel(page, 'chart-cluster-statistics-hover.png')
})

test('chart-cluster-statistics-weekly', async ({ page }) => {
  // 周线的柱跨天，从逐笔建不了：先按 K 线算，角落说一句。
  await openPanel(page, {
    kind: 'chart', symbol: SIM1, width: 640, height: 400, settings: { timeframe: 'W' },
    layers: [{ id: 'cs', ref: 'cluster-statistics', hidden: false }],
  })
  await expect(page.locator('.kc-chart-badges')).toContainText('集群统计要逐笔，只到日线（W 的柱跨天）；先按 K 线算')
})
