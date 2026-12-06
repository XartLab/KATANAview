// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 盘中信号回放（TSP G03 / G04，#2760）：一条走完整个模块的浏览器测试。分析组件面板开「盘中信号回放」，同一联动组里放一张 1 分钟图；
// 行情是服务测试车道里的模拟 A 股（605990 模拟沪主板），时间拨到 2026-10-16（周五）14:30 北京时间，近 5 个交易日的 1 分钟 K 都有。
// 断言的都是用户看得见的：汇总里的触发次数与交易日、每档的平均与上涨占比、表里的行；换信号后表跟着换；
// 点一行，同组的图摆到那一刻并把那一次标出来（序列标记的悬停说明写着信号名与时刻），图上还有这个信号的其余触发点。

const AFTERNOON = Date.parse('2026-10-16T14:30:00+08:00')
const SYMBOL = '605990.XSHG'

async function open(page: Page) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SYMBOL,
    width: 820,
    height: 640,
    time: AFTERNOON,
    group: 'A',
    displayZone: 'Asia/Shanghai',
    settings: { tool: 'cn-minute-signals' },
    peer: { kind: 'chart', settings: { timeframe: 'M1', barType: 'time' } },
  })
}

const tool = (page: Page) => page.locator('#pane .kc-msr')
const rows = (page: Page) => tool(page).locator('.kc-an-grid [data-row]')

async function choose(page: Page, select: string, option: string) {
  await tool(page).getByRole('combobox', { name: select }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** 图上这一份序列标记里，id 以 prefix 开头的几个的悬停说明（chart.hitInfo 读的就是悬停时出的那句话）。 */
const markTooltips = (page: Page, times: number[], prefix: string) =>
  page.evaluate(
    ({ times, prefix }) => {
      const chart = window.panelHarness.chart('harness2')!
      return times.map((time) => chart.hitInfo(`mark:series:${prefix}${time}`)?.tooltip ?? null)
    },
    { times, prefix },
  )

test('minute-signals-replay', async ({ page }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await open(page)

  // 1. 默认信号「价上穿分时均价」、近 5 个交易日：汇总写触发几次、哪几天，表里有行，每档有平均与上涨占比。
  const sum = tool(page).locator('.kc-msr-sum')
  await expect(sum).toContainText(/触发 \d+ 次 · 5 个交易日（10-12 至 10-16）/, { timeout: 30_000 })
  const count = Number(/触发 (\d+) 次/.exec((await sum.textContent())!)![1])
  expect(count).toBeGreaterThan(0)
  await expect(rows(page)).toHaveCount(Math.min(count, 200))
  // 每行：时刻（月-日 时:分）、价、之后的涨跌带正负号或「—」。
  const first = rows(page).first()
  await expect(first).toContainText(/10-1[2-6] \d\d:\d\d/)
  await expect(first).toContainText(/[+−]\d+\.\d\d%|—/)
  const grid = tool(page).locator('.kc-msr-grid')
  await expect(grid.locator('thead th')).toHaveText(['', '之后 5 分钟', '之后 15 分钟', '之后 30 分钟', '到收盘'])
  await expect(grid.locator('tbody tr').nth(0).locator('td').first()).toHaveText(/^[+−]?\d+\.\d\d%$/)
  await expect(grid.locator('tbody tr').nth(2).locator('td').first()).toHaveText(/^\d+%$/)
  await expect(tool(page).locator('.kc-msr-caveat')).toContainText('事后统计，不是预测')
  // 一天里的分布：48 格，至少一格有高度。
  const bars = tool(page).locator('.kc-msr-tod-bar')
  await expect(bars).toHaveCount(48)
  await expect
    .poll(() => bars.evaluateAll((list) => list.some((bar) => bar.getBoundingClientRect().height > 0)))
    .toBe(true)

  // 2. 换成「放量」：多出窗口与倍数两个下拉，触发次数跟着变（换信号只重算，不重取）。
  await choose(page, '信号', '放量')
  await expect(tool(page).getByRole('combobox', { name: '放量窗口' })).toBeVisible()
  await expect(tool(page).getByRole('combobox', { name: '倍数' })).toBeVisible()
  await expect(sum).not.toContainText(`触发 ${count} 次`)
  await expect(tool(page).locator('.kc-msr-rule')).toContainText('最近 1 分钟的量是再往前 1 分钟的 2 倍及以上')
  await choose(page, '信号', '价上穿分时均价')
  await expect(sum).toContainText(`触发 ${count} 次`)

  // 3. 点表上第一行（最新的一次）：同组的 1 分钟图摆到那一刻，那一次画大并写信号名与时刻；其余触发点也在图上。
  const label = (await first.locator('[data-col]').first().textContent())!.trim()
  await first.click()
  const time = Date.parse(`2026-${label.slice(0, 5)}T${label.slice(6, 11)}:00+08:00`)
  await expect
    .poll(async () => (await markTooltips(page, [time], 'signal:focus:'))[0], { timeout: 15_000 })
    .toMatch(new RegExp(`^价上穿分时均价 · ${label.slice(6, 11)}`))
  const others = await page.evaluate(() =>
    window.panelHarness
      .chart('harness2')!
      .mainSeries()
      .bars()
      .map((bar) => bar.time),
  )
  const tips = (await markTooltips(page, others, 'signal:')).filter((tip) => tip !== null)
  expect(tips.length).toBeGreaterThan(0)
  for (const tip of tips) expect(tip).toMatch(/^价上穿分时均价 · \d\d:\d\d · \d/)
  // 图的可见范围包住那一刻。
  const visible = await page.evaluate(() => window.panelHarness.chart('harness2')!.visibleTimeRange())
  expect(visible!.from).toBeLessThanOrEqual(time)
  expect(visible!.to).toBeGreaterThanOrEqual(time)

  // 4. 关掉「图上标出」：其余触发点摘掉，点过的那一次还在。
  await tool(page).getByRole('switch', { name: '在联动的图上标出' }).click()
  await expect
    .poll(async () => (await markTooltips(page, others, 'signal:')).filter((tip) => tip !== null).length)
    .toBe(0)
  expect((await markTooltips(page, [time], 'signal:focus:'))[0]).not.toBeNull()

  expect(errors).toEqual([])
})
