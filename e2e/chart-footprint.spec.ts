// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 足迹（#103）：模拟行情 03:00 UTC，1 分钟柱从逐笔建（价位明细要逐笔），画成按价位排的格子。

async function openFootprint(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { chartType: 'footprint', timeframe: 'M1', ...settings },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

test('chart-footprint', async ({ page }) => {
  // 时间柱也从逐笔建：每根都带价位明细，各行的量加起来等于柱的量；换成足迹时柱间距 80。
  await openFootprint(page)
  const check = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const sums = bars.slice(-5).map((bar) => {
      let volume = 0
      for (let at = 1; at < bar.priceVolumes!.length; at += 5) volume += bar.priceVolumes![at]
      return Math.abs(volume - bar.volume) < 1e-6
    })
    return { minute: bars.every((bar) => bar.time % 60_000 === 0), sums, spacing: chart.options().timeScale.barSpacing }
  })
  expect(check.minute).toBe(true)
  expect(check.sums).toEqual([true, true, true, true, true])
  expect(check.spacing).toBe(80)
  await expect(page.locator('.kc-chart-badges')).toHaveCount(0)
  await expectPanel(page, 'chart-footprint.png')
})

test('chart-footprint-delta', async ({ page }) => {
  await openFootprint(page, { footprintContent: 'delta', footprintColors: 'solid' })
  await expectPanel(page, 'chart-footprint-delta.png')
})

test('chart-footprint-profile', async ({ page }) => {
  // Bid/Ask Profile 配热力色，再叠一层 Volume Profile（照 ATAS 的 Additional Footprint）。
  await openFootprint(page, {
    footprintMode: 'bidAskProfile',
    footprintColors: 'heatVolume',
    additionalFootprint: true,
    additionalMode: 'volumeProfile',
    additionalColors: 'solid',
  })
  await expectPanel(page, 'chart-footprint-profile.png')
})

test('chart-footprint-weekly', async ({ page }) => {
  // 周线足迹（柱跨天，从逐笔建不了）：先按蜡烛画，角落说一句。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { chartType: 'footprint', timeframe: 'W' },
  })
  await expect(page.locator('.kc-chart-badges')).toContainText('足迹要逐笔，只到日线（W 的柱跨天）；先按蜡烛画')
})

test('chart-footprint-merge', async ({ page }) => {
  // 价位合并 10 个最小价位（#120）：SIM1 的最小价位 0.1，建柱时按 1 美元一档汇总，K 线的价也落在整数上。
  await openFootprint(page, { priceMerge: '10' })
  const check = await page.evaluate(() => {
    const bars = window.panelHarness.chart()!.mainSeries().bars()
    const whole = (value: number) => Math.abs(value - Math.round(value)) < 1e-9
    return {
      levels: bars.every((bar) => {
        for (let at = 0; at < bar.priceVolumes!.length; at += 5) if (!whole(bar.priceVolumes![at])) return false
        return true
      }),
      ohlc: bars.every((bar) => [bar.open, bar.high, bar.low, bar.close].every(whole)),
      tick: window.panelHarness.chart()!.options().footprint.tickSize,
    }
  })
  expect(check).toEqual({ levels: true, ohlc: true, tick: 1 })
  await expectPanel(page, 'chart-footprint-merge.png')
})
