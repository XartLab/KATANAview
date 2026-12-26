// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { costView } from './backtest-cost.ts'

const NONE = { commission: 0, slippage: 0 }
const fill = (side: 'buy' | 'sell', price: number, trade: number, bar: number) => ({
  bar,
  time: bar,
  side,
  qty: 1,
  price,
  commission: 0,
  trade,
})
const trade = (id: number, pnl: number) => ({ id, pnl, commission: 0, open: false })

describe('改账', () => {
  it('滑点按跳算，价低的那笔付得多：两笔都不够付，不拿平均数判', () => {
    // 100→101 与 1000→1000，每边滑点 1 元：各亏 1、2。
    const { closed } = costView(
      {
        fills: [fill('buy', 100, 0, 0), fill('sell', 101, 0, 1), fill('buy', 1000, 1, 2), fill('sell', 1000, 1, 3)],
        trades: [trade(0, 1), trade(1, 0)],
        equity: [1000, 1001, 1001, 1001],
        charges: [],
      },
      { initialCapital: 1000, tick: 1, was: NONE, now: { commission: 0, slippage: 1 }, funding: false },
    )
    expect(closed.map((item) => item.trade.pnl)).toEqual([-1, -2])
    expect(closed.every((item) => item.edge < item.cost)).toBe(true)
    expect(closed[0]!.cost).toBeCloseTo((2 / 201) * 10_000)
  })

  it('资金费已经在权益和每笔盈亏里：留着不重复扣，去掉要加回来', () => {
    const base = {
      fills: [fill('buy', 100, 0, 0), fill('sell', 110, 0, 2)],
      trades: [trade(0, 7)],
      equity: [1000, 1002, 1007],
      charges: [{ bar: 1, trade: 0, amount: -3 }],
    }
    const at = { initialCapital: 1000, tick: 1, was: NONE, now: NONE }
    const kept = costView(base, { ...at, funding: true })
    expect(kept).toMatchObject({ gross: 10, funding: -3, net: 7, equity: base.equity, grossEquity: [1000, 1005, 1010] })
    expect(kept.trades[0]!.pnl).toBe(7)
    const without = costView(base, { ...at, funding: false })
    expect(without).toMatchObject({ gross: 10, funding: null, net: 10, equity: [1000, 1005, 1010] })
    expect(without.trades[0]!.pnl).toBe(10)
  })
})
