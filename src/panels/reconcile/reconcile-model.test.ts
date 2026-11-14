// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Ledger, type LedgerAction } from '@katanaview/ledger'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { describe, expect, it } from 'vite-plus/test'
import { buildReconcileView, diffTrades, windowRange } from './reconcile-model'

const DAY = Date.UTC(2026, 10, 14)
const NOW = DAY + 12 * 3600_000
const RANGE = { from: DAY, to: NOW }

async function rig() {
  const ledger: Ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => NOW + 1000 })
  await ledger.ready
  const adapter = ledger.claimAdapter('okx')
  const made = adapter({ type: 'account.create', name: 'OKX', source: 'live', currency: 'USDT' }) as { id: string }
  adapter({ type: 'instrument.upsert', spec: BTC_PERP })
  const fee = (amount: string) => [{ kind: 'commission' as const, amount, currency: 'USDT' }]
  adapter({
    type: 'trade.add',
    account: made.id,
    trades: [
      {
        instrument: BTC_PERP.ref,
        side: 'buy',
        qty: '1',
        price: '100',
        time: DAY + 1000,
        execId: 'a',
        fees: fee('0.5'),
      },
      {
        instrument: BTC_PERP.ref,
        side: 'sell',
        qty: '1',
        price: '110',
        time: DAY + 2000,
        execId: 'b',
        fees: fee('0.5'),
      },
    ],
  } as LedgerAction)
  return { ledger, id: made.id, adapter }
}

describe('盈亏结构', () => {
  it('到手 = 毛盈亏 − 手续费；没有资金费流水写未实装；没有下单价的成交单独计数，不估滑点', async () => {
    const { ledger, id } = await rig()
    const view = buildReconcileView(ledger, id, RANGE, null)
    expect(view.bars.find((bar) => bar.id === 'take-home')).toEqual({ id: 'take-home', kind: 'total', value: '9' })
    expect(view.bars.find((bar) => bar.id === 'fees')).toMatchObject({ value: '-1' })
    expect(view.bars.find((bar) => bar.id === 'funding')).toEqual({
      id: 'funding',
      kind: 'unavailable',
      reason: 'not-implemented',
    })
    expect(view.bars.find((bar) => bar.id === 'slippage')).toMatchObject({ kind: 'unavailable', reason: 'no-arrival' })
    expect(view).toMatchObject({ noArrival: 2, trades: 2, state: { kind: 'none' } })
    // 有成交没有下单价：按下单价不倒推，不画
    expect(view.bars[0]).toEqual({ id: 'arrival', kind: 'unavailable', reason: 'no-arrival' })
  })
  it('窗口外的成交不算', async () => {
    const { ledger, id } = await rig()
    expect(buildReconcileView(ledger, id, { from: NOW, to: NOW + 1 }, null).trades).toBe(0)
  })
  it('对账状态跟着最近一条 trades 层记录；差异折成账户币种的金额，同一笔的几处差异算一笔', async () => {
    const { ledger, id, adapter } = await rig()
    const [first] = ledger.queryAll({ kind: 'trades', account: id }) as { id: string }[]
    const diffs = [
      { kind: 'fee', ourId: first.id, theirId: 'a', field: 'fee.USDT', ours: '0.5', theirs: '0.92' },
      { kind: 'price', ourId: first.id, theirId: 'a', field: 'price', ours: '100', theirs: '101' },
      { kind: 'missing', ourId: null, theirId: 'z', field: null, ours: null, theirs: null },
    ] as const
    adapter({
      type: 'reconcile.add',
      account: id,
      runs: [
        {
          from: DAY,
          to: NOW,
          layer: 'trades',
          status: 'diff',
          counts: { ours: 2, theirs: 3, matched: 1 },
          diffs: [...diffs],
          at: NOW,
          endpoint: 'okx:fills',
        },
      ],
    })
    const view = buildReconcileView(ledger, id, RANGE, null)
    // 手续费差 0.42，价差 1 × 数量 1
    expect(view.state).toEqual({ kind: 'diff', amount: '1.42', count: 2 })
    expect(diffTrades([...diffs])).toBe(2)
  })
})

describe('时间窗', () => {
  it('今日 / 本周（周一起）/ 本月，UTC', () => {
    expect(windowRange('day', NOW).from).toBe(DAY)
    // 2026-11-14 是周六，本周从 11-09 起
    expect(windowRange('week', NOW).from).toBe(Date.UTC(2026, 10, 9))
    expect(windowRange('month', NOW).from).toBe(Date.UTC(2026, 10, 1))
  })
})
