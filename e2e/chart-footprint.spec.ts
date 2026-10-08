import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 足迹（#103）：模拟行情 03:00 UTC，1 分钟柱从逐笔建（价位明细要逐笔），画成按价位排的格子。

async function openFootprint(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 400, settings: { chartType: 'footprint', timeframe: 'M1', ...settings } })
  await page.waitForFunction(() => (window.panelHarness.chart()?.bars().length ?? 0) > 0, undefined, { timeout: 20_000 })
  await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve)) })
}

test('chart-footprint', async ({ page }) => {
  // 时间柱也从逐笔建：每根都带价位明细，各行的量加起来等于柱的量；换成足迹时柱间距 80。
  await openFootprint(page)
  const check = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.bars()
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

test('chart-footprint-pending', async ({ page }) => {
  // 这一版还没做的内容、显示方式：角落说一句，先按默认画。周线足迹（柱跨天）先按蜡烛画。
  await openFootprint(page, { footprintContent: 'trades', footprintMode: 'volumeProfile' })
  await expect(page.locator('.kc-chart-badges')).toContainText('内容 trades 先按 Bid × Ask 写')
  await expect(page.locator('.kc-chart-badges')).toContainText('显示方式 volumeProfile 先按 Full Row 画')
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 640, height: 400, settings: { chartType: 'footprint', timeframe: 'W' } })
  await expect(page.locator('.kc-chart-badges')).toContainText('足迹只到日线')
})
