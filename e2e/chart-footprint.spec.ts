// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { footprintColumns } from './chart-pixels'
import { SIM1, openPanel } from './support'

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

/**
 * 足迹格子涂的是买卖失衡的热力色（卖多偏红、买多偏绿）：每根收完的柱，格子底色里占多数的那种色要跟整根柱的买卖差对得上，
 * 而且整张图上两种色都有。取柱中心左右各 36px、主图里的像素（底色至少 1000 个像素：没涂格子时只有十字线与现价线那零星的 30 个）。
 */
async function expectHeat(page: Page) {
  await expect
    .poll(
      async () => {
        const columns = await footprintColumns(page)
        return (
          columns.length >= 3 &&
          columns.every((column) => Math.max(column.fillUp, column.fillDown) > 1000) &&
          columns.every((column) =>
            column.sell > column.buy ? column.fillDown > column.fillUp : column.fillUp > column.fillDown,
          ) &&
          columns.some((column) => column.fillUp > 1000) &&
          columns.some((column) => column.fillDown > 4000)
        )
      },
      { timeout: 5_000 },
    )
    .toBe(true)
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
  await expectHeat(page)
})

test('chart-footprint-delta', async ({ page }) => {
  // 只写每个价位的 Delta，格子是实色（不涂热力）：底色涂得少，数是红字（负）与绿字（正），卖多的柱红字比绿字多。
  await openFootprint(page, { footprintContent: 'delta', footprintColors: 'solid' })
  await expect
    .poll(
      async () => {
        const columns = await footprintColumns(page)
        return (
          columns.length >= 3 &&
          columns.every((column) => column.fillDown < 2000 && column.redText > 150) &&
          columns.some((column) => column.greenText > 60) &&
          columns.every((column) => (column.sell > column.buy ? column.redText > column.greenText : true))
        )
      },
      { timeout: 5_000 },
    )
    .toBe(true)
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
  // 每根柱里：价位上的蓝色横条（量的分布）画出来了（条的像素不少于 600），格子上也有热力色。
  await expect
    .poll(
      async () => {
        const columns = await footprintColumns(page)
        return (
          columns.length >= 3 &&
          columns.every((column) => column.blue > 600 && column.fillUp + column.fillDown > 800) &&
          columns.some((column) => column.fillUp > 700) &&
          columns.some((column) => column.fillDown > 700)
        )
      },
      { timeout: 5_000 },
    )
    .toBe(true)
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
  await expectHeat(page)
})
