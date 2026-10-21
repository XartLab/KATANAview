// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 导出图表数据（#199，照 TradingView 的 Export chart data）：右键菜单「导出图表数据」下载 CSV，已载入的全部柱各一行（不只是看得见的），
// 加上图上看得见的各指标。入口只在右键菜单里（测试台挂的就是面板主体）；文件内容经 Playwright 的下载事件读出来，跟图上的数据比。

type Open = { settings?: Record<string, unknown>; layers?: { id: string; ref: string; hidden: boolean }[] }

async function openChart(page: Page, { settings = {}, layers }: Open = {}) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 360, settings, layers })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

const loadedBars = (page: Page) => page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().slice())

/** 右键打开图表菜单，点「导出图表数据」，读下载下来的文件。 */
async function exportCsv(page: Page) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + 200, box.y + 150, { button: 'right' })
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /导出图表数据/ }).click()
  const file = await download
  const text = await readFile((await file.path())!, 'utf8')
  // CSV 前面有 BOM（Excel 打开中文不乱码）；换行是 CRLF，最后一行后面也有。
  expect(text.startsWith('\uFEFF')).toBe(true)
  const lines = text.slice(1).split('\r\n')
  expect(lines.pop()).toBe('')
  return {
    name: file.suggestedFilename(),
    header: lines[0].split(','),
    rows: lines.slice(1).map((line) => line.split(',')),
  }
}

/**
 * 图例里最新一根（没有十字线时）的收盘价，用户看到的字。数字是逐位滚动的，滚出去的旧字（k-roll-out）还在 DOM 里，不算。
 */
const legendClose = (page: Page) =>
  page
    .locator('.kc-legend-row.is-symbol .kc-legend-kv.is-value')
    .filter({ has: page.locator('i', { hasText: '收' }) })
    .locator('.k-roll')
    .evaluate((roll) =>
      [...roll.querySelectorAll('.k-roll-slot')].map((slot) => slot.lastElementChild!.textContent).join(''),
    )

test('chart-export-data', async ({ page }) => {
  // 放大到只看得见一小段，导出的仍是已载入的全部柱：行数 = 柱数，首末行跟图上的数据一致。
  await openChart(page, {
    settings: { timezone: 'utc' },
    layers: [
      { id: 'ma', ref: 'sma', hidden: false },
      { id: 'rsi', ref: 'rsi', hidden: false },
      { id: 'ema', ref: 'ema', hidden: true },
    ],
  })
  await page.evaluate(() => window.panelHarness.chart()!.zoom(6))
  const before = await loadedBars(page)
  const range = await page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!)
  expect(before.length).toBeGreaterThan(100)
  expect(range.to - range.from).toBeLessThan(before.length / 2)

  const { name, header, rows } = await exportCsv(page)
  const bars = await loadedBars(page)
  expect(bars).toHaveLength(before.length)

  // 文件名照截图：品种、周期、时刻（测试台固定在 2026-10-08 03:00 UTC）。
  expect(name).toBe('SIM1USDT.P_sim-M5-2026-10-080300.csv')
  // 表头：时间、开高低收、成交量，后面是看得见的指标（隐藏的 EMA 不在）。
  expect(header).toEqual(['time', 'open', 'high', 'low', 'close', 'volume', 'SMA 20 收盘', 'RSI 14 收盘'])
  expect(rows).toHaveLength(bars.length)
  expect(rows.every((row) => row.length === header.length)).toBe(true)

  // 时间是 ISO 8601，UTC（设置了 UTC）写 Z，早的在前；每一行的时刻跟那根柱的开盘时间一一对上。
  expect(rows[0][0]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  expect(rows.map((row) => Date.parse(row[0]))).toEqual(bars.map((bar) => bar.time))

  // 首末行的开高低收、成交量跟引擎里的柱一致；价格的小数位跟图例上写的一样。
  const decimals = (await legendClose(page)).split('.')[1]?.length ?? 0
  for (const [row, bar] of [
    [rows[0], bars[0]],
    [rows.at(-1)!, bars.at(-1)!],
  ] as const) {
    expect(row.slice(1, 5)).toEqual([bar.open, bar.high, bar.low, bar.close].map((value) => value.toFixed(decimals)))
    expect(Number(row[5])).toBeCloseTo(bar.volume, 6)
  }
  // 最后一行的收盘价就是图例上用户看到的那个字。
  expect(rows.at(-1)![4]).toBe(await legendClose(page))

  // 指标：头 19 根 SMA 20 没有值、留空（不是 0 也不是 NaN）；最后一根的值跟图例读数写的一样（副图 RSI 也是）。
  expect(rows.slice(0, 19).every((row) => row[6] === '')).toBe(true)
  expect(rows[19][6]).not.toBe('')
  const readout = await page.evaluate(() =>
    window.panelHarness
      .chart()!
      .studyReadout(null)
      .filter((item) => item.id !== 'ema')
      .map((item) => item.values[0].text),
  )
  expect(rows.at(-1)!.slice(6)).toEqual(readout)
})

test.describe('浏览器在上海', () => {
  test.use({ timezoneId: 'Asia/Shanghai' })

  test('chart-export-data-local-time', async ({ page }) => {
    // 时区设置是「本地」（默认）：时间带本地的偏移 +08:00，而且跟柱的开盘时间是同一个时刻。
    await openChart(page, { settings: { timezone: 'local' } })
    const { header, rows } = await exportCsv(page)
    const bars = await loadedBars(page)
    expect(header).toEqual(['time', 'open', 'high', 'low', 'close', 'volume'])
    expect(rows[0][0]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/)
    expect(rows.map((row) => Date.parse(row[0]))).toEqual(bars.map((bar) => bar.time))
  })

  test('chart-export-data-utc-setting', async ({ page }) => {
    // 设置里选 UTC 就写 Z，不跟着浏览器的时区走。
    await openChart(page, { settings: { timezone: 'utc' } })
    const { rows } = await exportCsv(page)
    expect(rows[0][0]).toMatch(/Z$/)
  })
})

test('chart-export-data-tick-bars', async ({ page }) => {
  // 非时间柱：几根可以同一毫秒开，时间带毫秒，一根一行，每行的时刻精确到毫秒对得上。
  await openChart(page, { settings: { barType: 'tick', barSize: 500, timezone: 'utc' } })
  const bars = await loadedBars(page)
  const { name, rows } = await exportCsv(page)
  expect(bars.length).toBeGreaterThan(50)
  expect(rows).toHaveLength(bars.length)
  expect(rows[0][0]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
  expect(rows.map((row) => Date.parse(row[0]))).toEqual(bars.map((bar) => bar.time))
  expect(name).toMatch(/^SIM1USDT\.P_sim-/)
})

test('chart-export-data-disabled', async ({ page }) => {
  // 没有行情连接：图上没有柱，菜单里这一项置灰，写明为什么。
  await openPanel(page, { kind: 'chart', symbol: SIM1, connect: false, width: 640, height: 360 })
  await page.locator('.kc-chart-plot').click({ button: 'right' })
  const item = page.getByRole('menuitem', { name: /导出图表数据/ })
  await expect(item).toBeVisible()
  await expect(item).toHaveAttribute('aria-disabled', 'true')
  await expect(item).toContainText('没有图表数据')
})
