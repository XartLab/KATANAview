// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 非时间柱的「还差多少收柱」（#110，照 ATAS 的 Bar Timer）：现价标签下面一行。在测试里按最后一根柱自己算该写什么，
// 再让时间往前走，看实时那根收柱以后数字回到 N 附近。

async function openBars(page: Page, settings: Record<string, unknown>) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 360, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

/** 现价标签的第二行，与最后一根柱：笔数、高低收（最小价位 0.1 换成整数跳）。 */
const state = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 1]
    let trades = 0
    for (let at = 2; at < bar.priceVolumes!.length; at += 5) trades += bar.priceVolumes![at]
    const tick = (price: number) => Math.round(price * 10)
    return {
      note: chart.options().lastPrice.note,
      count: bars.length,
      trades,
      high: tick(bar.high),
      low: tick(bar.low),
      close: tick(bar.close),
    }
  })

test('chart-bar-progress-tick', async ({ page }) => {
  await openBars(page, { barType: 'tick', barSize: 100 })
  const first = await state(page)
  // 最后一根还在形成时写「还差 100 − 笔数 笔」；刚好收完那一刻还没有新柱，不写。
  expect(first.note).toBe(first.trades < 100 ? `还差 ${100 - first.trades} 笔` : null)
  // 往前走十秒（模拟行情一秒几十笔）：开了新柱，数字跟着新的那根。
  await setTime(page, FIXED_TIME + 10_000)
  await expect.poll(async () => (await state(page)).count, { timeout: 10_000 }).toBeGreaterThan(first.count)
  const next = await state(page)
  expect(next.note).toBe(next.trades < 100 ? `还差 ${100 - next.trades} 笔` : null)
})

test('chart-bar-progress-range', async ({ page }) => {
  // Range 50：往上到 低 + 50、往下到 高 − 50，写近的那个；没有周期也照写（时间柱的倒计时不出现）。
  await openBars(page, { barType: 'range', barSize: 50 })
  const { note, high, low, close } = await state(page)
  expect(note).toBe(`还差 ${Math.min(low + 50 - close, close - (high - 50))} 跳`)
})

test('chart-bar-progress-time', async ({ page }) => {
  // 时间柱不写：现价标签下面是倒计时（时间柱接数据源的 K 线，没有价位明细）。
  await openBars(page, { barType: 'time', timeframe: 'M1' })
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().lastPrice.note)).toBeNull()
})
