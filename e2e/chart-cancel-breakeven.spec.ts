// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 分别撤买单 / 卖单与保本（#1732 F7，照 ATAS Chart Trader 的 Cancel Bids / Cancel Asks / Cancel All 与 Breakeven）：
// 右键图上的委托线或持仓线，菜单里撤全部买单、撤全部卖单、撤全部挂单；持仓线另有「保本」，把止损移到开仓均价。
// 断言用户看到的：台账里还剩哪些挂单、图上止损线落在哪一价。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const PLOT_X = 300
const REPLAY = 'SIM1USDT-PERP.SIM'

type OrderRow = {
  id: string
  state: string
  side: string
  type: string
  price: string | null
  stopPrice: string | null
}
const working = async (page: Page, account: string) =>
  (await page.evaluate((id) => window.agent!.execution.orders({ account: id }) as OrderRow[], account)).filter(
    (order) => order.state === 'working',
  )
const position = (page: Page, account: string) =>
  page.evaluate(
    (id) =>
      (window.agent!.execution.positions(id) as { qty: string; avgPrice: string | null }[]).find(
        (row) => row.qty !== '0',
      ) ?? null,
    account,
  )
const lastClose = (page: Page): Promise<number> =>
  page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().at(-1)!.close)
const yOf = (page: Page, price: number) =>
  page.evaluate((p) => window.panelHarness.chart()!.priceToCoordinate(p)!, price)

async function openTradingChart(page: Page) {
  await page.setViewportSize({ width: 1100, height: 760 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, settings: { timeframe: 'M1' }, width: 1000, height: 420 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(async (instrument) => {
    const result = await window.panelHarness.execution.openReplayAccount({
      name: '图上交易',
      instrument,
      currency: 'USDT',
      initialCash: '100000',
    })
    if (!result.ok) throw new Error(result.message)
    return result.id!
  }, REPLAY)
  await setTime(page, FIXED_TIME + 120_000)
  await expect(page.getByRole('button', { name: /^买 / })).toBeEnabled({ timeout: 30_000 })
  await frames(page)
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  return { account, box }
}

const place = (page: Page, account: string, side: 'buy' | 'sell', price: number) =>
  page.evaluate(
    async ([id, instrument, s, p]) => {
      const result = await window.panelHarness.execution.place({
        account: id as string,
        instrument: instrument as string,
        side: s as 'buy' | 'sell',
        type: 'limit',
        qty: '1',
        price: String(p),
      })
      if (!result.ok) throw new Error(result.message)
    },
    [account, REPLAY, side, price] as const,
  )

test.describe('撤买单 / 卖单与保本', () => {
  test('chart-trade-cancel-side: 右键委托线：撤全部买单只撤买单，撤全部挂单撤剩下的', async ({ page }) => {
    const { account, box } = await openTradingChart(page)
    // 三张都挂在画面里：取最近二十根的最高、最低与最新收盘之间的价（不会立刻成交）
    const { close, top, bottom } = await page.evaluate(() => {
      const bars = window.panelHarness.chart()!.mainSeries().bars().slice(-20)
      return {
        close: bars.at(-1)!.close,
        top: Math.max(...bars.map((bar) => bar.high)),
        bottom: Math.min(...bars.map((bar) => bar.low)),
      }
    })
    const low = Number(Math.min((close + bottom) / 2, close - 0.5).toFixed(1))
    await place(page, account, 'buy', low)
    await place(page, account, 'buy', Number(Math.min(low - 0.3, (low + bottom) / 2).toFixed(1)))
    const high = Number(Math.max((close + top) / 2, close + 0.5).toFixed(1))
    await place(page, account, 'sell', high)
    await expect.poll(async () => (await working(page, account)).length).toBe(3)
    await frames(page)

    await page.mouse.click(box.x + PLOT_X, box.y + (await yOf(page, low)), { button: 'right' })
    await page.getByRole('menuitem', { name: '撤全部买单' }).click()
    await expect.poll(async () => (await working(page, account)).map((order) => order.side)).toEqual(['sell'])
    await frames(page)

    await page.mouse.click(box.x + PLOT_X, box.y + (await yOf(page, high)), { button: 'right' })
    await expect(page.getByRole('menuitem', { name: '撤全部买单' })).toBeDisabled()
    await page.getByRole('menuitem', { name: '撤全部挂单' }).click()
    await expect.poll(() => working(page, account)).toEqual([])
  })

  test('chart-trade-breakeven: 右键持仓线「保本」：止损挂在开仓均价（按价位取整）上，图上止损线在那一价', async ({
    page,
  }) => {
    const { account, box } = await openTradingChart(page)
    await page.getByRole('button', { name: /^买 / }).click()
    await setTime(page, FIXED_TIME + 130_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toMatchObject({ qty: '1' })
    const avg = Number((await position(page, account))!.avgPrice)
    // 多头保本要现价在均价上方（止损要低于最新价）：模拟行情是时间的纯函数，往前拨到涨过均价为止
    let at = FIXED_TIME + 130_000
    for (let step = 0; step < 40 && (await lastClose(page)) <= avg + 0.1; step++) {
      at += 30_000
      await setTime(page, at)
      await frames(page)
    }
    expect(await lastClose(page)).toBeGreaterThan(avg + 0.1)
    await frames(page)
    await page.mouse.click(box.x + PLOT_X, box.y + (await yOf(page, avg)), { button: 'right' })
    await page.getByRole('menuitem', { name: '保本（止损移到开仓价）' }).click()
    const expected = Math.ceil(avg * 10 - 1e-9) / 10
    await expect
      .poll(async () => (await working(page, account)).find((order) => order.type === 'stop')?.stopPrice ?? null)
      .not.toBeNull()
    const stop = (await working(page, account)).find((order) => order.type === 'stop')!
    expect(Number(stop.stopPrice)).toBeCloseTo(expected, 6)
    // 图上多了一条止损线（读屏列表里同一份文字）
    await expect(
      page
        .getByRole('list', { name: '图上的交易线' })
        .getByRole('listitem')
        .filter({ hasText: /^止损 / }),
    ).toHaveCount(1)
  })
})
