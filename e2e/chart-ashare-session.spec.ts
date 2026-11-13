// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 模拟 A 股的开市时段（#455）：图表打开一只模拟 A 股，横轴上 11:30 后直接接 13:00，午休那一段没有柱也不留空；
// 时间走到收盘后不再长新柱。时间固定在 2026-10-08（周四，国庆休市之后第一个交易日）上海时间，行情是时间的纯函数。

const MAIN = '605990.XSHG'
const sh = (clock: string) => Date.parse(`2026-10-08T${clock}:00+08:00`)

async function openChart(page: Page, time: number) {
  await page.setViewportSize({ width: 1100, height: 560 })
  await openPanel(page, {
    kind: 'chart',
    symbol: MAIN,
    width: 1000,
    height: 460,
    time,
    displayZone: 'Asia/Shanghai',
    settings: { timeframe: 'M1' },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

const barTimes = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => bar.time),
  )

test('chart-ashare-lunch-break', async ({ page }) => {
  await openChart(page, sh('14:30'))
  const times = await barTimes(page)
  const lastMorning = times.indexOf(sh('11:29'))
  expect(lastMorning).toBeGreaterThan(0)
  // 11:29 的下一根就是 13:00，午休的 90 分钟里没有柱。
  expect(times[lastMorning + 1]).toBe(sh('13:00'))
  expect(times.some((time) => time >= sh('11:30') && time < sh('13:00'))).toBe(false)
  // 横轴上也是紧挨着的：11:29 到 13:00 的间距跟别处相邻两根的间距一样，没有给午休留空。
  const { gap, normal } = await page.evaluate(
    ([a, b, c, d]) => {
      const chart = window.panelHarness.chart()!
      const x = (time: number) => chart.timeToCoordinate(time)!
      return { gap: x(b) - x(a), normal: x(d) - x(c) }
    },
    [sh('11:29'), sh('13:00'), sh('10:00'), sh('10:01')],
  )
  expect(normal).toBeGreaterThan(0)
  expect(gap).toBeCloseTo(normal, 3)
})

test('chart-ashare-after-close', async ({ page }) => {
  await openChart(page, sh('14:30'))
  await setTime(page, sh('16:00'))
  await expect.poll(async () => (await barTimes(page)).at(-1), { timeout: 10_000 }).toBe(sh('14:59'))
  // 收盘后再走一阵，也没有新柱。
  await setTime(page, sh('18:00'))
  // browser-practice-allow fixed-wait: 证明收盘后再走两个小时、1.5 秒内也没有新柱（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(1500)
  expect((await barTimes(page)).at(-1)).toBe(sh('14:59'))
})
