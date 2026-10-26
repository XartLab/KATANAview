// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM_EX_RIGHTS_DATE, simFactors } from '../packages/market/src/sim/index.ts'
import { openPanel } from './support'

// 复权开关（#460）：模拟深主板（004998@sim）在 2026-06-15 有一次除权除息（10 送 3 派 5，模拟市场里写死的）。
// 经本机服务（共用的测试服务，车道时钟钉在 FIXED_TIME）打开它的日线，点底栏的 ADJ 切到前复权：
// 除权日之前的每一根都按因子（除权前一天的不复权收盘 ÷ 除权参考价）往下调了，之后的不变；再点一下回到不复权。
// 断言的是图上序列里的柱（用户看到的就是它画出来的），因子由测试自己从模拟市场算一遍，不读界面里的数。

const SYMBOL = '004998@sim'
const EX_DAY = Date.parse(`${SIM_EX_RIGHTS_DATE}T00:00:00Z`)
const [{ factor: FACTOR }] = simFactors(SYMBOL)

const closes = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map((bar) => [bar.time, bar.close] as const),
  )

test('chart-adjust-forward', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 560 })
  await openPanel(page, { kind: 'chart', symbol: SYMBOL, width: 1000, height: 460, settings: { timeframe: 'D' } })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 100, undefined, {
    timeout: 20_000,
  })
  const raw = new Map(await closes(page))
  const before = [...raw.keys()].filter((time) => time < EX_DAY)
  const after = [...raw.keys()].filter((time) => time >= EX_DAY)
  expect(before.length).toBeGreaterThan(20)
  expect(after.length).toBeGreaterThan(20)
  // 不复权价在除权日跳下来一截（因子 > 1.3）。
  expect(FACTOR).toBeGreaterThan(1.3)

  const toggle = page.getByRole('button', { name: '复权', exact: true })
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle).toHaveText('ADJ')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  // 开着时字是强调色（跟关着时不同）。
  const color = await toggle.evaluate((element) => getComputedStyle(element).color)
  await page.mouse.move(0, 0)

  // 换成复权的柱：除权日之前的收盘都变成不复权 ÷ 因子，之后的不变。
  await expect
    .poll(async () => {
      const shown = new Map(await closes(page))
      return before.every((time) => Math.abs(shown.get(time)! - raw.get(time)! / FACTOR) < 1e-9)
    })
    .toBe(true)
  const forward = new Map(await closes(page))
  for (const time of after) expect(forward.get(time)).toBe(raw.get(time))
  // 除权前一天的前复权收盘接上除权日：跟除权日的开盘差不到一个涨跌停（不复权时差了三成多）。
  const lastBefore = before.at(-1)!
  const exOpen = await page.evaluate(
    (time) =>
      window.panelHarness
        .chart()!
        .mainSeries()
        .bars()
        .find((bar) => bar.time === time)!.open,
    EX_DAY,
  )
  expect(Math.abs(forward.get(lastBefore)! / exOpen - 1)).toBeLessThan(0.1)
  expect(raw.get(lastBefore)! / exOpen).toBeGreaterThan(1.2)

  // 再点一下：回到不复权，颜色也回去。
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => new Map(await closes(page)).get(lastBefore)).toBe(raw.get(lastBefore))
  expect(await toggle.evaluate((element) => getComputedStyle(element).color)).not.toBe(color)
})
