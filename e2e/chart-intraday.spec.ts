// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { loadSimDirectory } from '@katanaview/market/sim'
import { frames } from './chart-pixels'
import { openPanel } from './support'

// 分时预设（#459）：图型菜单最后一项「分时（昨收为基准）」。模拟 A 股沪主板 605990，时间固定在 2026-10-08（周四）上海时间 14:00，
// 这时 1 分钟线已经跨过午休。断言用户看得到的：基准线在交易所给的昨收上、价格轴围绕它上下对称、11:30 收盘的那根后面直接接 13:00、
// 图例里有 VWAP 均价线、倒计时不写。期望的昨收从行情另读，不拿被测的代码当答案。

const STOCK = '605990.XSHG'
const NOW = Date.parse('2026-10-08T14:00:00+08:00')
const prevClose = () => loadSimDirectory({ now: () => NOW }).quotes.get(STOCK)!.prevClose!

async function open(page: Page) {
  await openPanel(page, {
    kind: 'chart',
    symbol: STOCK,
    width: 1400,
    height: 600,
    toolbar: true,
    time: NOW,
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

const applyPreset = async (page: Page) => {
  await page.getByRole('button', { name: /^图表类型/ }).click()
  await page.getByRole('menuitem', { name: '分时（昨收为基准）' }).click()
}

test('intraday: 选「分时」后基线图以昨收为基准、价格轴上下对称、有均价线', async ({ page }) => {
  await open(page)
  await applyPreset(page)
  const want = prevClose()
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().seriesType)).toBe('baseline')
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().baselinePrice)).toBe(want)
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().priceScale.centerOn)).toBe(want)
  await frames(page)
  // 价格轴围绕昨收：显示范围的中点就是昨收，昨收在窗格正中。
  await expect
    .poll(async () => {
      const range = await page.evaluate(() => window.panelHarness.chart()!.visiblePriceRange())
      return range ? Math.abs((range.low + range.high) / 2 - want) / want : 1
    })
    .toBeLessThan(1e-6)
  const panes = await page.evaluate(() => window.panelHarness.chart()!.panes()[0])
  const y = await page.evaluate((price) => window.panelHarness.chart()!.priceToCoordinate(price), want)
  expect(Math.abs(y! - panes.height / 2)).toBeLessThan(1.5)
  // 均价线：图例里有 VWAP；倒计时关了。
  await expect(page.locator('.kc-legend').getByText('VWAP').first()).toBeVisible()
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().lastPrice.countdown)).toBe(false)
})

test('intraday: 午休那段没有柱，11:30 前的最后一根后面直接接 13:00', async ({ page }) => {
  await open(page)
  await applyPreset(page)
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().intervalMs)).toBe(60_000)
  // 今天（上海时间 10-08）的 1 分钟柱的时刻。
  const clock = await page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => new Date(bar.time + 8 * 3_600_000).toISOString())
      .filter((time) => time.startsWith('2026-10-08'))
      .map((time) => time.slice(11, 16)),
  )
  expect(clock[0]).toBe('09:30')
  const lunch = clock.filter((time) => time > '11:30' && time < '13:00')
  expect(lunch).toEqual([])
  const before = clock.filter((time) => time <= '11:30').at(-1)
  const after = clock.find((time) => time >= '13:00')
  expect(before).toBeDefined()
  expect(after).toBe('13:00')
  expect(clock.indexOf(after!)).toBe(clock.lastIndexOf(before!) + 1)
})

test('intraday: 没选分时的基线图基线还在窗格正中（选项不给就跟以前一样）', async ({ page }) => {
  await open(page)
  await page.evaluate(() => window.panelHarness.settings({ chartType: 'baseline' }))
  await frames(page)
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().baselinePrice)).toBeNull()
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().priceScale.centerOn)).toBeNull()
})
