// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// #829：RSI、Stochastic、CCI、MFI 的超买超卖线与零轴可改。参数写进图层，副图上的虚线要画在新的值上、旧值那里不再有线。

async function open(page: Page, ref: string, params: Record<string, number>) {
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'study', ref, hidden: false, params }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50, undefined, {
    timeout: 20_000,
  })
}

/** 副图里价格 value 那一行像素里「比上方 3 像素亮出一截」的点数：虚线画在那里就多，没有线就近乎 0。 */
const strength = (page: Page, value: number) =>
  page.evaluate((price) => {
    const chart = window.panelHarness.chart()!
    const pane = chart.panes().find((item) => item.id !== 'main')!
    // 不先取整 CSS 坐标：dpr 1.75 下先取整再乘缩放会落到线的上一行设备像素（CCI 的 150 就这样只数到 8 个点）。
    const y = chart.priceToCoordinate(price, pane.id)! + pane.top
    const canvas = chart.screenshot()
    const scale = canvas.width / chart.element.clientWidth
    const width = Math.floor(canvas.width * 0.6)
    const ctx = canvas.getContext('2d')!
    const row = ctx.getImageData(0, Math.round(y * scale), width, 1).data
    const above = ctx.getImageData(0, Math.round((y - 4) * scale), width, 1).data
    let count = 0
    for (let x = 0; x < width; x++)
      if (row[x * 4] + row[x * 4 + 1] + row[x * 4 + 2] - above[x * 4] - above[x * 4 + 1] - above[x * 4 + 2] > 60)
        count++
    return count
  }, value)

const CASES: [string, Record<string, number>, number, number][] = [
  ['rsi', { upper: 60, middle: 45, lower: 40 }, 60, 70],
  ['stochastic', { upper: 90, lower: 10 }, 90, 80],
  ['cci', { upper: 150, middle: 20, lower: -150 }, 150, 100],
  ['mfi', { upper: 90, lower: 10 }, 90, 80],
]

for (const [ref, params, moved, original] of CASES) {
  test(`indicator-levels-${ref}`, async ({ page }) => {
    await open(page, ref, params)
    // 先把两个值都挪进画面再比：新值那一行有线，旧默认值那一行没有。
    await expect.poll(() => strength(page, moved), { timeout: 5_000 }).toBeGreaterThan(10)
    const stale = await strength(page, original)
    const fresh = await strength(page, moved)
    expect(fresh).toBeGreaterThan(stale * 2)
  })
}
