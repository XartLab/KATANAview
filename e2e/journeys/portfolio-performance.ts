// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'
import { createLedger, type LedgerAction } from '@katanaview/ledger'
import { simBars, simInstrumentByRef } from '../../packages/market/src/sim/sim-market'
import { simTrades } from '../../packages/market/src/sim/trades'
import { openTradingStore } from '../../packages/service/src/trading/store.ts'

const DAY = 86400000
// 只给这一条旅程的离线数据目录注入交易所回报。成交从同一 SIM 历史逐笔取价，
// 净值回报独立算出，特意保留 3 USDT 无对应流水，核对界面是否暴露该差额。
export async function seedPerformance(dir: string) {
  const now = Date.now()
  const start = Math.floor(now / DAY) * DAY - 3 * DAY
  const asset = simInstrumentByRef('SIM1USDT-PERP.SIM')!
  const observations = [4, 28, 52, 56].map((hour) => {
    const end = start + hour * 3600000
    return simTrades(asset, { start: end - 60000, end, limit: 1, now })[0]
  })
  const close = simBars(asset, 'D', { start, end: start + DAY - 1, limit: 1, now })[0].close
  const store = openTradingStore({ path: join(dir, 'trading.sqlite') })
  const ledger = createLedger({ now: Date.now, externalPlaybooks: true, open: async () => store.ledgerPort })
  try {
    await ledger.ready
    const submit = ledger.claimAdapter('returns')
    const put = (action: LedgerAction) => {
      const result = submit(action)
      if (!result.ok) throw Error(action.type + ' ' + JSON.stringify(result.message))
      return result.id
    }
    function create(name: string, currency: string) {
      return put({
        type: 'account.create',
        name,
        source: 'sim',
        currency,
        external: { provider: 'returns', ref: 'demo:' + name },
      })!
    }
    const account = create('SIM-RETURNS', 'USDT')
    put({
      type: 'instrument.upsert',
      spec: {
        ref: asset.ref,
        kind: 'linear',
        base: 'SIM1',
        quote: 'USDT',
        tickSize: '0.1',
        qtyStep: '0.00001',
        contractSize: '1',
        allowShort: true,
      },
    })
    const fill = (
      account: string,
      instrument: string,
      currency: string,
      comment: string,
      side: 'buy' | 'sell',
      qty: string,
      time: number,
      price: string,
    ) => {
      const ref = comment + '-' + side
      const orderId = put({
        type: 'order.add',
        account,
        orders: [
          {
            instrument,
            side,
            type: 'limit',
            state: 'filled',
            qty,
            filledQty: qty,
            price,
            avgPrice: price,
            createdAt: time - 1,
            endedAt: time,
            by: 'strategy',
            comment,
            exchangeOrderId: ref,
          },
        ],
      })!
      put({
        type: 'trade.add',
        account,
        trades: [
          {
            instrument,
            side,
            qty,
            price,
            time,
            orderId,
            execId: ref,
            fees: [{ kind: 'commission', amount: '1', currency }],
          },
        ],
      })
      return Array.from(ledger.snapshot().trades.values()).find(
        (t) => t.accountId === account && t.orderId === orderId,
      )!.id
    }
    const ids = observations.map(({ price, time }, i) =>
      fill(account, asset.ref, 'USDT', i < 2 ? 'ALPHA' : 'BETA', i % 2 ? 'sell' : 'buy', '0.01', time, String(price)),
    )
    const alpha = (observations[1].price - observations[0].price) * 0.01 - 2
    const beta = (observations[3].price - observations[2].price) * 0.01 - 2
    const mark = (close - observations[0].price) * 0.01
    put({
      type: 'cashflow.add',
      account,
      cashflows: [
        { time: start + 6 * 3600000, kind: 'deposit', currency: 'USDT', amount: '1000' },
        { time: start + 7 * 3600000, kind: 'interest', currency: 'USDT', amount: '5000' },
        { time: start + 31 * 3600000, kind: 'funding', currency: 'USDT', amount: '-7500', instrument: asset.ref },
        { time: start + 57 * 3600000, kind: 'interest', currency: 'USDT', amount: '12000' },
      ],
    })
    const wallets = [100000, 105999, 98500 + alpha, 110503 + alpha + beta]
    const equities = wallets.map((v, i) => v + (i === 1 ? mark : 0))
    const profit = equities.slice(1).map((e, i) => e - equities[i] - (i === 0 ? 1000 : 0))
    put({
      type: 'snapshot.add',
      account,
      snapshots: equities.map((v, i) => ({
        time: start + i * DAY,
        equity: v.toFixed(6),
        wallet: wallets[i].toFixed(6),
        unrealized: (v - wallets[i]).toFixed(6),
        currency: 'USDT',
        source: 'exchange',
        reason: 'day_roll',
      })),
    })
    const fx = create('SIM-FX', 'CNY')
    put({
      type: 'account.update',
      account: fx,
      patch: {
        venue: {
          link: 'connected',
          linkAt: now,
          baselined: true,
          hedge: false,
          mismatch: [],
          balances: {
            at: now,
            equityUsd: null,
            items: [
              { ccy: 'CNY', equity: '800', equityUsd: '100', available: '800', frozen: '0' },
              { ccy: 'EUR', equity: '100', equityUsd: '125', available: '100', frozen: '0' },
            ],
          },
        },
      },
    })
    put({
      type: 'cashflow.add',
      account: fx,
      cashflows: [
        { time: start + 1, kind: 'dividend', currency: 'CNY', amount: '24' },
        { time: start + 2, kind: 'interest', currency: 'EUR', amount: '10' },
        { time: start + 3, kind: 'interest', currency: 'USD', amount: '8' },
      ],
    })
    const stock = simInstrumentByRef('605990.XSHG')!
    const [buy, sell] = simBars(stock, 'D', { end: start - 1, limit: 2, now })
    put({
      type: 'instrument.upsert',
      spec: {
        ref: stock.ref,
        kind: 'stock',
        base: '605990',
        quote: 'CNY',
        tickSize: '0.01',
        contractSize: '1',
        allowShort: false,
      },
    })
    fill(fx, stock.ref, 'CNY', 'EQUITY', 'buy', '400', buy.time + 6 * 3600000, String(buy.close))
    fill(fx, stock.ref, 'CNY', 'EQUITY', 'sell', '200', sell.time + 6 * 3600000, String(sell.close))
    await ledger.flush()
    return { alpha, beta, ids, equities, profit, realized: (sell.close - buy.close) * 200 }
  } finally {
    ledger.close()
    store.close()
  }
}

type Report = Awaited<ReturnType<typeof seedPerformance>>
const numberOf = (v: string) => Number(v.replaceAll(',', '').replace('−', '-').replace('%', ''))
const near = (v: string, n: number) => expect(Math.abs(numberOf(v) - n), v + ' ≈ ' + String(n)).toBeLessThan(0.016)
const stat = async (root: Locator, id: string, target: number) => {
  const value = root.locator('[data-stat="' + id + '"] .k-stat-value')
  await expect
    .poll(async () => Math.abs(numberOf(await value.innerText()) - target), { message: id })
    .toBeLessThan(0.016)
}
const cells = (row: Locator) => row.getByRole('cell').allTextContents()
const periods = (cash: Locator) =>
  cash.getByRole('table', { name: '分期收益与差额' }).getByRole('row').filter({ hasText: 'USDT' })
export async function checkAllocation(cash: Locator, report: Report) {
  const { alpha, beta } = report
  const table = cash.getByRole('table', { name: '收支明细 · USDT' })
  for (const [owner, amount] of [
    ['ALPHA', alpha],
    ['BETA', beta],
  ] as const) {
    const rows = table.locator('tbody tr').filter({ hasText: owner })
    await expect(rows).toHaveCount(3)
    const amounts = await Promise.all((await rows.all()).map((row) => row.getByRole('cell').nth(4).innerText()))
    expect(amounts.filter((s) => numberOf(s) === -1).length).toBeGreaterThanOrEqual(2)
    near(String(amounts.reduce((a, b) => a + numberOf(b), 0)), amount)
  }
  await stat(cash, 'assigned', alpha + beta)
  await stat(cash, 'unassigned', 9500)
  await stat(cash, 'external', 1000)
  await stat(cash, 'reconstructed', alpha + beta + 9500)
  await stat(cash, 'residual', 3)
  await stat(cash, 'period-pnl', alpha + beta + 9503)
  await stat(cash, 'change', alpha + beta + 10503)
}

async function checkOpening(cash: Locator, report: Report) {
  await stat(cash, 'period-pnl', report.profit[1])
  const evidence = cash.getByRole('table', { name: '区间成交与开仓依据' })
  await expect(evidence.getByRole('row').filter({ hasText: '前期开仓' })).toContainText(report.ids[0])
  await expect(evidence.getByRole('row').filter({ hasText: '本期' })).toContainText(report.ids[1])
  await expect(evidence).not.toContainText(report.ids[2])
  await stat(cash, 'paid-fees', -1)
}

export async function checkWindows(cash: Locator, report: Report) {
  await cash.getByRole('button', { name: '收益分期', exact: true }).click()
  const days = periods(cash)
  await expect(days).toHaveCount(3)
  for (const [i, pnl] of report.profit.entries()) {
    const values = await cells(days.nth(i))
    near(values[2], report.equities[i])
    near(values[3], report.equities[i + 1])
    near(values[4], i === 0 ? 1000 : 0)
    near(values[7], i === 2 ? 3 : 0)
    near(values[8], pnl)
  }
  await days.nth(1).getByRole('button').click()
  await checkOpening(cash, report)
  await cash.getByText('按月', { exact: true }).click()
  await expect(days.first()).toBeVisible()
  const months = await days.count()
  expect(months).toBeLessThanOrEqual(2)
  let total = 0
  for (let i = 0; i < months; i++) {
    const values = await cells(days.nth(i))
    near(values[8], numberOf(values[3]) - numberOf(values[2]) - numberOf(values[4]))
    total += numberOf(values[8])
  }
  near(String(total), report.alpha + report.beta + 9503)
  await cash.getByText('滚动核对', { exact: true }).click()
  const size = cash.locator('input[aria-label="滚动期数"]')
  await size.fill('2')
  await size.press('Enter')
  const rolling = cash.getByRole('table', { name: '原币滚动收益' }).getByRole('row').filter({ hasText: 'USDT' })
  await expect(rolling).toHaveCount(2)
  for (const i of [0, 1]) {
    const values = await cells(rolling.nth(i))
    near(values[7], report.equities[i])
    near(values[8], report.equities[i + 2])
    near(values[9], i === 0 ? 1000 : 0)
    near(values[10], report.profit[i] + report.profit[i + 1])
    near(values[5], i === 0 ? -2 : -3)
  }
  await rolling.first().getByRole('button').click()
  await stat(cash, 'period-pnl', report.profit[0] + report.profit[1])
  await expect(cash.getByRole('table', { name: '区间成交与开仓依据' })).toContainText(report.ids[0])
}

export async function checkDrawdown(cash: Locator, report: Report) {
  await cash.getByText('按日', { exact: true }).click()
  const deepest = cash.getByRole('button', { name: '最深一段回撤', exact: true })
  const daily = periods(cash)
  await expect(daily).toHaveCount(3)
  near((await cells(daily.nth(1)))[10], report.profit[1])
  await deepest.click()
  await checkOpening(cash, report)
  await cash.getByText('收盘重建', { exact: true }).click()
  const rows = cash.getByRole('table', { name: '收盘损益重建' }).getByRole('row').filter({ hasText: '日线收盘' })
  await expect(rows).toHaveCount(3)
  for (const [i, pnl] of report.profit.entries()) {
    const values = await cells(rows.nth(i))
    near(values[6], pnl - (i === 2 ? 3 : 0))
    near(values[9], i === 1 ? pnl : 0)
    near(values[10], pnl)
    near(values[11], i === 2 ? 3 : 0)
  }
  await deepest.click()
  await checkOpening(cash, report)
}

export async function checkCurrency(page: Page, analysis: Locator, report: Report) {
  await analysis.getByRole('button', { name: '跨账户敞口', exact: true }).click()
  const exposure = analysis.locator('.kc-account-exposure')
  await exposure.getByRole('button', { name: '跨币种损益', exact: true }).click()
  const table = exposure.getByRole('table', { name: '跨币种损益明细' })
  const row = (ccy: string) =>
    table
      .getByRole('row')
      .filter({ hasText: 'SIM-FX' })
      .filter({ has: page.getByRole('cell', { name: ccy, exact: true }) })
  const select = async (currency: string) => {
    await exposure.getByRole('combobox', { name: '损益展示币' }).click()
    await page.getByRole('option', { name: currency, exact: true }).click()
    await expect(table.getByRole('columnheader').last()).toHaveText(currency)
  }
  for (const [unit, rate, route] of [
    ['USD', 0.125, 'CNY → USD'],
    ['EUR', 0.1, 'CNY → USD → EUR'],
  ] as const) {
    if (unit !== 'USD') await select(unit)
    const cny = row('CNY')
    await expect(cny.getByRole('cell').nth(7)).toHaveText(route)
    await expect(cny.getByRole('cell').nth(10)).not.toHaveText('—')
    const values = await cells(cny)
    near(values[2], report.realized)
    near(values[4], 2)
    near(values[5], 24)
    near(values[8], rate)
    for (const i of [2, 3, 4, 5, 6]) near(values[i + 7], numberOf(values[i]) * rate)
  }
  await select('CNY')
  const dollars = await cells(row('USD'))
  expect(dollars[7]).toBe('USD → CNY')
  near(dollars[8], 8)
  near(dollars[12], 64)
  near(dollars[13], 64)
}
