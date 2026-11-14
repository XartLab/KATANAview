// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 模拟盘（#1108）：用实时行情练手的账户（本机服务里开，行情是测试车道的模拟行情），下单走网关、锁与账户风控，
// 成交按 A 股规则（T+1、涨停排队、佣金）或加密规则（市价、限价、止损）撮合。两个场景各占一个市场，都在冒烟集里。
// 断言的是用户看得到的：图上买卖条的反应、持仓与成交的数、被拒的原因、图上持仓线的账户牌；时间用 setTime 拨。

const STOCK = '605990.XSHG'
const sh = (day: string, clock: string) => Date.parse(`${day}T${clock}:00+08:00`)
const THURSDAY = sh('2026-10-08', '10:30')
const FRIDAY = sh('2026-10-09', '10:30')

type Exec = {
  positions: (id: string) => { instrument: string; qty: string; fees: { currency: string; amount: string }[] }[]
}
const positions = (page: Page, account: string) =>
  page.evaluate((id) => (window.panelHarness.execution as unknown as Exec).positions(id), account)

async function openAccount(page: Page, market: 'ashare' | 'crypto', cash: string) {
  return page.evaluate(
    async (input) => {
      const result = await window.panelHarness.execution.openPaperAccount(input)
      if (!result.ok) throw new Error(result.message)
      return result.id!
    },
    {
      name: market === 'ashare' ? '模拟 A 股' : '模拟加密',
      market,
      initialCash: cash,
      currency: market === 'ashare' ? 'CNY' : 'USDT',
    },
  )
}

async function setQty(page: Page, qty: string) {
  const box = page.getByLabel('数量', { exact: true })
  await box.fill(qty)
  await box.blur()
}

test('paper-ashare: 市价买 100 股有持仓和佣金；当天卖被 T+1 拒，下一个交易日能卖', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: STOCK, width: 1100, height: 700, time: THURSDAY })
  const account = await openAccount(page, 'ashare', '1000000')
  await expect(page.getByRole('group', { name: '模拟盘下单' })).toBeVisible()
  await setQty(page, '100')
  // 实时行情刚订阅时服务会回「稍等一下再下」（算涨跌停要昨收）：行情到了再点；市价单等下一笔成交，拨一下时间行情才推来
  const held = async () => (await positions(page, account)).find((row) => row.instrument === STOCK)?.qty
  await expect(async () => {
    if ((await held()) === undefined) await page.getByRole('button', { name: /^买/ }).first().click()
    await setTime(page, THURSDAY + 5_000)
    expect(await held()).toBe('100')
  }).toPass()
  // 佣金扣了（最低 5 元）
  const fees = (await positions(page, account)).find((row) => row.instrument === STOCK)?.fees ?? []
  expect(Number(fees.find((fee) => fee.currency === 'CNY')?.amount ?? 0)).toBeGreaterThanOrEqual(5)
  // 同一天卖：T+1 拒，原因写在买卖条右边
  await page.getByRole('button', { name: /^卖/ }).first().click()
  await expect(page.getByRole('status').filter({ hasText: 'T+1' })).toBeVisible()
  expect((await positions(page, account)).find((row) => row.instrument === STOCK)?.qty).toBe('100')
  // 下一个交易日
  await setTime(page, FRIDAY)
  await expect(async () => {
    if ((await held()) === '100') await page.getByRole('button', { name: /^卖/ }).first().click()
    await setTime(page, FRIDAY + 5_000)
    expect((await held()) ?? '0').toBe('0')
  }).toPass()
})

test('paper-crypto: 加密模拟盘市价单成交，交易锁锁着时开仓被拒', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1100, height: 700, time: FIXED_TIME })
  const account = await openAccount(page, 'crypto', '100000')
  await expect(page.getByRole('group', { name: '模拟盘下单' })).toBeVisible()
  await setQty(page, '2')
  // 图上持仓线的标签是画在画布上的字：截下画出来的字
  await page.evaluate(() => {
    const drawn: string[] = []
    Object.assign(window, { drawnText: drawn })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push(String(text))
      return original.call(this, text, ...rest)
    }
  })
  await page.getByRole('button', { name: /^买/ }).first().click()
  await setTime(page, FIXED_TIME + 5_000)
  await expect.poll(async () => (await positions(page, account)).find((row) => row.instrument === SIM1)?.qty).toBe('2')
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { drawnText: string[] }).drawnText.some((text) => text.startsWith('模拟 多 2')),
      ),
    )
    .toBe(true)
  await page.evaluate(() => window.panelHarness.execution.setLocked(true))
  await page.getByRole('button', { name: /^买/ }).first().click()
  await expect(page.getByRole('status').filter({ hasText: '锁' })).toBeVisible()
  expect((await positions(page, account)).find((row) => row.instrument === SIM1)?.qty).toBe('2')
})

test('paper-badge-positions: 持仓表里模拟盘账户写「模拟」牌', async ({ page }) => {
  await openPanel(page, { kind: 'positions', symbol: null, group: 'A', width: 1300, height: 380, time: FIXED_TIME })
  const account = await openAccount(page, 'crypto', '100000')
  await page.evaluate(
    async ([id, instrument]) => {
      const result = await window.panelHarness.execution.place({
        account: id,
        instrument,
        side: 'buy',
        type: 'market',
        qty: '1',
      })
      if (!result.ok) throw new Error(result.message)
    },
    [account, SIM1] as const,
  )
  await setTime(page, FIXED_TIME + 5_000)
  await expect(page.getByRole('treegrid').getByText('模拟', { exact: true }).first()).toBeVisible()
})
