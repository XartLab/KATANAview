// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { frames } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 图上交易的热键（#1732 F8，照 ATAS Trading with Hotkeys 的默认键）：图有焦点、在回放交易里时 Q 平仓、R 反手、E 撤全部、Z 撤限价单、X 撤止损单；
// 平仓、反手走和按钮同一个确认（一键交易开着直接发）。不在回放交易时这几个字母照旧开品种搜索。断言台账里的挂单、持仓与弹出的框。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const REPLAY = 'SIM1USDT-PERP.SIM'

type OrderRow = { state: string; side: string; type: string }
const working = async (page: Page, account: string) =>
  (await page.evaluate((id) => window.agent!.execution.orders({ account: id }) as OrderRow[], account))
    .filter((order) => order.state === 'working')
    .map((order) => `${order.side}:${order.type}`)
    .sort()
const position = (page: Page, account: string) =>
  page.evaluate(
    (id) => (window.agent!.execution.positions(id) as { qty: string }[]).find((row) => row.qty !== '0')?.qty ?? null,
    account,
  )
const plot = (page: Page) => page.locator('.kc-chart-plot')

async function openChart(page: Page) {
  await page.setViewportSize({ width: 1100, height: 760 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, settings: { timeframe: 'M1' }, width: 1000, height: 420 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

async function startReplayTrading(page: Page) {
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
  return account
}

const place = (page: Page, account: string, side: 'buy' | 'sell', type: 'limit' | 'stop', offset: number) =>
  page.evaluate(
    async ([id, instrument, s, kind, off]) => {
      const close = window.panelHarness.chart()!.mainSeries().bars().at(-1)!.close
      const price = String(Number((close + (off as number)).toFixed(1)))
      const result = await window.panelHarness.execution.place({
        account: id as string,
        instrument: instrument as string,
        side: s as 'buy' | 'sell',
        type: kind as 'limit' | 'stop',
        qty: '1',
        ...(kind === 'limit' ? { price } : { stopPrice: price }),
      })
      if (!result.ok) throw new Error(result.message)
    },
    [account, REPLAY, side, type, offset] as const,
  )

test.describe('图上交易的热键', () => {
  test('chart-trade-hotkeys: Z 撤限价单、X 撤止损单、E 撤全部；Q 平仓先弹确认，一键交易开着直接平', async ({
    page,
  }) => {
    await openChart(page)
    const account = await startReplayTrading(page)
    // 现价下方：两张买入限价；上方：一张买入止损、一张卖出限价
    await place(page, account, 'buy', 'limit', -2)
    await place(page, account, 'buy', 'limit', -3)
    await place(page, account, 'buy', 'stop', 3)
    await place(page, account, 'sell', 'limit', 4)
    await expect.poll(() => working(page, account)).toEqual(['buy:limit', 'buy:limit', 'buy:stop', 'sell:limit'])
    await plot(page).focus()
    await page.keyboard.press('z')
    await expect.poll(() => working(page, account)).toEqual(['buy:stop'])
    await page.keyboard.press('x')
    await expect.poll(() => working(page, account)).toEqual([])
    await place(page, account, 'buy', 'limit', -2)
    await place(page, account, 'buy', 'stop', 3)
    await plot(page).focus()
    await page.keyboard.press('e')
    await expect.poll(() => working(page, account)).toEqual([])

    // 有仓位：Q 先弹平仓确认（一键交易关着，默认），取消不平
    await page.getByRole('button', { name: /^买 / }).click()
    await setTime(page, FIXED_TIME + 130_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toBe('1')
    await plot(page).focus()
    await page.keyboard.press('q')
    const dialog = page.getByRole('dialog', { name: '平仓' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect.poll(() => position(page, account)).toBe('1')
    // 一键交易开着：Q 直接平
    await page.evaluate(() => window.panelHarness.setOneTap(true))
    await plot(page).focus()
    await page.keyboard.press('q')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await setTime(page, FIXED_TIME + 140_000)
    await expect.poll(() => position(page, account), { timeout: 30_000 }).toBeNull()
  })

  test('chart-trade-hotkeys-idle: 不在回放交易时 Q 照旧开品种搜索，不下单', async ({ page }) => {
    await openChart(page)
    await plot(page).focus()
    await page.keyboard.press('q')
    await expect
      .poll(() => page.evaluate(() => window.panelHarness.dialogs))
      .toEqual([{ type: 'instruments', query: 'Q' }])
  })
})
