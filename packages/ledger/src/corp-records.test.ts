// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { planCorpActions, beijingDayStart, type CorpPlan } from './corp-actions.ts'
import type { LedgerAction, LedgerResult } from './actions.ts'
import { createLedger } from './ledger-store.ts'
import { createMemoryPort } from './port.ts'
import type { Cashflow, Trade } from './types.ts'

// 台账的 corp.add（#2984）：只由适配器写；同一（kind, key）再写一次跳过（幂等）；写进去之后仓位、可卖、余额都按送转与红利算。

const NOW = beijingDayStart('2026-06-15') + 16 * 3_600_000
const REF = '600000.XSHG'
let counter = 0

async function setup() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => NOW,
    newId: () => `n${++counter}`,
  })
  await ledger.ready
  const adapter = ledger.claimAdapter('replay')
  const made = adapter({ type: 'account.create', name: '模拟盘', currency: 'CNY', source: 'paper' })
  const account = (made as { id: string }).id
  adapter({
    type: 'instrument.upsert',
    spec: {
      ref: REF,
      kind: 'stock',
      base: '600000',
      quote: 'CNY',
      tickSize: '0.01',
      qtyStep: '1',
      allowShort: false,
    },
  })
  adapter({
    type: 'cashflow.add',
    account,
    cashflows: [{ time: NOW - 30 * 86_400_000, kind: 'deposit', currency: 'CNY', amount: '100000' }],
  })
  adapter({
    type: 'trade.add',
    account,
    trades: [
      { instrument: REF, side: 'buy', qty: '1000', price: '10', time: beijingDayStart('2026-06-01') + 36_000_000 },
    ],
  })
  return { ledger, account, adapter }
}

const plan = (ledger: Awaited<ReturnType<typeof setup>>['ledger'], account: string): CorpPlan => {
  const trades = ledger.queryAll({ kind: 'trades', account }) as Trade[]
  const flows = (ledger.queryAll({ kind: 'cashflows', account }) as Cashflow[]).flatMap((flow) =>
    flow.corp ? [{ ...flow, corp: flow.corp }] : [],
  )
  return planCorpActions({
    instrument: REF,
    tickSize: '0.01',
    trades,
    flows,
    events: [
      {
        instrument: REF,
        asset: 'stock',
        recordDate: '2026-06-12',
        exDate: '2026-06-15',
        payDate: '2026-06-15',
        bonusPer10: '3',
        cashPer10: '2.5',
        plan: '10送3股派2.5元(含税)',
        source: { provider: 'sim', dataset: 'cn.events', report: null },
      },
    ],
    now: NOW,
  })
}

const write = (send: (action: LedgerAction) => LedgerResult, account: string, made: CorpPlan) =>
  send({
    type: 'corp.add',
    account,
    trades: made.trades.map((trade) => ({
      instrument: REF,
      side: trade.side,
      qty: trade.qty,
      time: trade.time,
      corp: trade.corp,
    })),
    cashflows: made.flows.map((flow) => ({
      instrument: REF,
      time: flow.time,
      currency: 'CNY',
      amount: flow.amount,
      corp: flow.corp,
    })),
  })

describe('corp.add', () => {
  it('写进去之后仓位、余额按送转与红利算；再写一次跳过', async () => {
    const { ledger, account, adapter } = await setup()
    const made = plan(ledger, account)
    expect(made.trades).toHaveLength(1)
    expect(made.flows.map((flow) => flow.corp.kind)).toEqual(['dividendAccrual', 'dividendPayment'])
    const first = write(adapter, account, made)
    expect(first).toMatchObject({ ok: true, added: 3 })
    const position = ledger.derive().positions(account)[0]!
    expect(position.qty).toBe('1300')
    // 均价 10000 ÷ 1300（不含费用，同仓位表）
    expect(position.avgPrice!.startsWith('7.692307692307692')).toBe(true)
    // 余额：入金 100000 + 红利 250（应收是 0，不重复算）
    expect(ledger.derive().summary(account)!.balance).toBe('100250')
    // 重跑：规划是空的；硬写同一批也被跳过
    expect(plan(ledger, account)).toEqual({ trades: [], flows: [] })
    expect(write(adapter, account, made)).toMatchObject({ ok: true, added: 0, skipped: 3 })
    expect(ledger.derive().positions(account)[0]!.qty).toBe('1300')
  })

  it('界面与 Agent 不能写公司行为', async () => {
    const { ledger, account } = await setup()
    const made = plan(ledger, account)
    expect(write((action) => ledger.action(action, 'ui'), account, made)).toMatchObject({ ok: false })
  })
})
