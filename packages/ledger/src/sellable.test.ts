// SPDX-License-Identifier: AGPL-3.0-only
// 可卖分解与 TSP 口径逐项一致。sellable.golden.json 是用 tick-stock-panel（MIT，提交 ef7a9c9）paper.py 的
// replay_positions / _available_of / sell_capacity 摘出的纯逻辑、用 Python 跑出来的（生成方式写在 JSON 的 _source 里）。
import { describe, expect, it } from 'vite-plus/test'
import golden from './sellable.golden.json'
import { sellableBreakdown, sellableByInstrument, sellableOfTrades, type Settlement } from './sellable.ts'
import type { Order } from './types.ts'

describe('可卖分解：TSP 金样例', () => {
  for (const testCase of golden.cases)
    it(testCase.name, () => {
      const settlements = testCase.settlement as Record<string, Settlement>
      const result = sellableByInstrument({
        fills: testCase.fills as { instrument: string; side: 'buy' | 'sell'; qty: string; tradeDate: string }[],
        accountId: 'a',
        orders: testCase.pendingSells.map(
          (order, index) =>
            ({ ...order, id: String(index), accountId: 'a', side: 'sell', state: 'working', filledQty: '0' }) as Order,
        ),
        today: testCase.today,
        settlementOf: (instrument) => settlements[instrument] ?? 'T+1',
      })
      expect(Object.fromEntries(result)).toEqual(testCase.expect)
    })
})

describe('可卖分解', () => {
  it('分解自洽：持仓 = 可卖 + T+1 锁定 + 挂单占用（挂单没超过 T+1 可卖时）', () => {
    const result = sellableBreakdown({
      fills: [
        { side: 'buy', qty: '500', tradeDate: '2026-10-20' },
        { side: 'buy', qty: '300', tradeDate: '2026-10-21' },
      ],
      reserved: '200',
      today: '2026-10-21',
      settlement: 'T+1',
    })
    expect(result).toEqual({ held: '800', available: '500', t1Locked: '300', reserved: '200', sellable: '300' })
  })

  it('小数数量（加密现货之类）照十进制算，不走浮点', () => {
    const result = sellableBreakdown({
      fills: [
        { side: 'buy', qty: '0.1', tradeDate: '2026-10-20' },
        { side: 'buy', qty: '0.2', tradeDate: '2026-10-20' },
      ],
      reserved: '0.1',
      today: '2026-10-21',
      settlement: 'T+0',
    })
    expect(result).toMatchObject({ held: '0.3', sellable: '0.2' })
  })

  it('成交时刻经调用方给的交易日换算：期初持仓没有买入日', () => {
    const basis = { settlement: 'T+1' as const, today: '2026-10-21', tradeDateOf: (time: number) => `2026-10-${time}` }
    const result = sellableOfTrades(
      [
        { side: 'buy', qty: '1000', time: 21, opening: true },
        { side: 'buy', qty: '100', time: 21 },
      ],
      '0',
      basis,
    )
    expect(result).toMatchObject({ held: '1100', available: '1000', t1Locked: '100' })
  })
})
