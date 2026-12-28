// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { openPanel, setTime } from './support'

// A 股日序列存档（#2167 第一刀）：上游的涨跌分布只给当天，本机服务每个交易日 15:05 之后存一份，之后按日期取回。
// 测试车道里拨三个交易日（09-29、09-30、10-08，中间 10-01 到 10-07 休市）的 20:00，服务自己存；再在「涨跌分布（按日）」里选日期：
// 有存档的日子看到那天的数（上涨家数每个交易日不同），没存过的交易日（09-28）看到「没有存档」，休市日看到「不是交易日」，不拿别的日子顶。

const at = (text: string) => Date.parse(`${text}+08:00`)
const readout = (page: Page, label: string) =>
  page.locator('.kc-an-readout').filter({ hasText: label }).locator('[data-slot="metric-value"]')

// 边栏的上涨家数是存档里涨跌分布各档（涨停到 0–3% 五档）加出来的（#3243，不含北交所），带千分位。各档来自车道里的模拟全市场
// （sim-ashare-universe.ts 的 breadthRow，随日期推演），不是 cn-boards.ts 里那套按日期挪三的公式，所以这里不算具体数：
// 只认「是个数」「两天不同」「同一天再取回来不变」。
const risingText = async (page: Page) => (await rising(page).innerText()).replace(/\s+/g, ' ')
const risingCount = (text: string) => text.match(/^上涨 ([\d,]+) · /)?.[1] ?? null
const rising = (page: Page) => page.locator('.kc-an-segbar-legend li').filter({ hasText: '上涨' })

async function pick(page: Page, date: string) {
  await fillDateTime(page.locator('#pane'), '交易日的日期', date)
}

test('按日期取回收盘后存下的涨跌分布；没存过的日子是空态', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 760,
    height: 700,
    toolbar: true,
    time: at('2026-09-29T20:00:00'),
    // 一开始就选往日：整个过程里没有任何一次「看当天」的实时读，存档只能是服务自己定时存的。
    settings: { tool: 'cn-breadth-day', tradeDate: '2026-09-28' },
  })
  const distribution = page.getByRole('figure', { name: '上涨 · 平盘 · 下跌' })
  await expect(distribution.getByText('2026-09-28 这一天没有存档')).toBeVisible()
  // 车道的时钟一天天往后拨：09-29、09-30 的 20:00 各过一次 15:05，服务各存一份；10-08 是休市后的第一个交易日。
  await setTime(page, at('2026-09-30T20:00:00'))
  await setTime(page, at('2026-10-08T20:00:00'))

  await pick(page, '2026-09-29')
  await expect(rising(page)).toHaveText(/^上涨\s*[\d,]+ · /)
  await expect(page.getByText('这一天没有存档')).toHaveCount(0)
  const on29 = risingCount(await risingText(page))
  await pick(page, '2026-09-30')
  await expect(rising(page)).not.toHaveText(new RegExp(`^上涨\\s*${on29} · `))
  const on30 = risingCount(await risingText(page))
  expect(on30).not.toBeNull()
  expect(on30).not.toBe(on29)
  await pick(page, '2026-09-29')
  await expect(rising(page)).toHaveText(new RegExp(`^上涨\\s*${on29} · `))

  await pick(page, '2026-09-28')
  await expect(distribution.getByText('2026-09-28 这一天没有存档')).toBeVisible()
  await expect(readout(page, '涨停家数')).not.toHaveText(/^\d+$/)
  await pick(page, '2026-10-02')
  await expect(distribution.getByText('2026-10-02 不是交易日')).toBeVisible()
})
