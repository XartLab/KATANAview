// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { beijingDayStart, planCorpActions, type Cashflow, type CorpAction, type Trade } from '@katanaview/ledger'
import { corpEntries, entryStatus, exchangeZoneOf, planFacts, planTitle, splitTradeNote } from './corp-view'

// 公司行为行（#2984）：一次方案的几条记录合成一行，写法「10 送 3 派 5 元（税前）」，除权日（含）到到账日买的批次写「不享有」。

const REF = '004998.XSHE'
const base = { rev: 0, deletedAt: null, batchId: 'b', origin: 'adapter:replay' as const }
const trade = (id: string, side: 'buy' | 'sell', qty: string, time: number, corp?: CorpAction): Trade => ({
  ...base,
  id,
  accountId: 'a',
  instrument: REF,
  kind: 'fill',
  side,
  qty,
  price: corp ? '0' : '10',
  time,
  seq: 1,
  execId: null,
  orderId: null,
  fees: [],
  liquidity: null,
  positionSide: null,
  effectHint: null,
  note: '',
  playbookId: null,
  dedupeKey: null,
  ...(corp ? { corp } : {}),
})

function ledgerOf(extraBuy: boolean) {
  const buy = trade('t1', 'buy', '1000', beijingDayStart('2026-06-10') + 36_000_000)
  const plan = planCorpActions({
    instrument: REF,
    tickSize: '0.01',
    trades: [buy],
    flows: [],
    events: [
      {
        instrument: REF,
        asset: 'stock',
        recordDate: '2026-06-12',
        exDate: '2026-06-15',
        payDate: '2026-06-15',
        bonusPer10: '3',
        cashPer10: '5',
        plan: '10送3股派5元(含税)',
        source: { provider: 'sim', dataset: 'cn.events', report: null },
      },
    ],
    prevCloses: { '2026-06-15': '12.30' },
    now: beijingDayStart('2026-06-15'),
  })
  const trades = [
    buy,
    ...plan.trades.map((item, index) => trade(`s${index}`, item.side, item.qty, item.time, item.corp)),
    // 除权日当天买的：不享有
    ...(extraBuy ? [trade('t2', 'buy', '200', beijingDayStart('2026-06-15') + 36_000_000)] : []),
  ]
  const flows: Cashflow[] = plan.flows.map((item, index) => ({
    ...base,
    id: `c${index}`,
    accountId: 'a',
    time: item.time,
    kind: 'dividend',
    currency: 'CNY',
    amount: item.amount,
    instrument: REF,
    note: '',
    corp: item.corp,
  }))
  return { trades, flows }
}

describe('公司行为行', () => {
  it('一次方案一行：送转、应收、到账合在一起；写法、日子、前后股数与成本价', () => {
    const { trades, flows } = ledgerOf(false)
    const [entry] = corpEntries(trades, flows)
    expect(entry).toMatchObject({ kind: 'plan', split: { side: 'buy', qty: '300' }, paid: { amount: '500' } })
    expect(planTitle(entry!.corp)).toBe('10 送 3 派 5 元（税前）')
    expect(entryStatus(entry!).text).toBe('红利已到账')
    expect(planFacts(entry!, 'CNY', 0, 2)).toEqual({
      recordDate: '2026-06-12',
      exDate: '2026-06-15',
      payDate: '2026-06-15',
      qty: '1,000 → 1,300',
      cost: '10.000 → 7.692',
      cash: '500.00',
      ref: '12.30 → 9.08',
    })
    expect(splitTradeNote(entry!.corp, '300', 'buy')).toBe('送转到账 300 股 · 10 送 3 派 5 元（税前）')
  })

  it('除权日当天买的批次写进「不享有」', () => {
    const { trades, flows } = ledgerOf(true)
    const [entry] = corpEntries(trades, flows)
    expect(entry!.excluded.map((item) => [item.id, item.qty])).toEqual([['t2', '200']])
  })

  it('时刻按交易所时区写：A 股是 Asia/Shanghai（除权日零点不落到前一天），加密没有交易所规则', () => {
    expect(exchangeZoneOf(REF)).toBe('Asia/Shanghai')
    expect(exchangeZoneOf('BTCUSDT.BINANCE')).toBeNull()
  })
})
