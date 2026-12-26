// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { costView, fundingCharges } from './backtest-cost.ts'

const HOUR = 3_600_000
const NONE = { commission: 0, slippage: 0 }

describe('平衡点', () => {
  it('没有成交、毛利就亏、被资金费吃光，各说各的，都没有平衡点', () => {
    const empty = { fills: [], trades: [], equity: [100, 100] }
    const at = { initialCapital: 100, tick: 1, was: NONE, now: NONE, funding: null }
    expect(costView(empty, at)).toMatchObject({ verdict: 'idle', breakEven: null, net: 0 })
    const fill = { bar: 0, time: 0, side: 'buy', qty: 1, price: 50, commission: 0, trade: 0, role: 'entry' } as const
    const losing = { fills: [fill], trades: [], equity: [100, 90] }
    expect(costView(losing, at)).toMatchObject({ verdict: 'gross-loss', breakEven: null, net: -10 })
    const winning = { ...losing, equity: [100, 105] }
    const paid = { ...at, funding: [{ bar: 1, trade: 0, amount: -8 }] }
    expect(costView(winning, paid)).toMatchObject({ verdict: 'funding-loss', breakEven: null, net: -3, funding: -8 })
  })
})

describe('资金费', () => {
  const day = Array.from({ length: 48 }, (_, index) => ({ time: index * HOUR, open: 100 + index }))
  const fill = (hour: number, side: 'buy' | 'sell', qty: number, trade = 0) => ({
    bar: hour,
    time: hour * HOUR,
    side,
    qty,
    price: 100,
    commission: 0,
    trade,
  })
  const rows = [0, 8, 16, 24, 32, 40, 48].map((hour) => ({ time: hour * HOUR, rate: 0.01 }))

  it('多头付、空头收；结算那一刻才进场的不付，才平仓的照付', () => {
    const fills = [fill(8, 'buy', 2), fill(24, 'sell', 2), fill(25, 'sell', 1, 1), fill(33, 'buy', 1, 1)]
    const got = fundingCharges(fills, day, rows, 48 * HOUR)
    expect(got.kind).toBe('ok')
    if (got.kind !== 'ok') return
    expect(got.charges.map(({ bar, trade }) => [bar, trade])).toEqual([
      [16, 0],
      [24, 0],
      [32, 1],
    ])
    expect(got.charges.map((item) => item.amount)).toEqual([
      expect.closeTo(-2 * 116 * 0.0001),
      expect.closeTo(-2 * 124 * 0.0001),
      expect.closeTo(132 * 0.0001),
    ])
  })

  it('历史从持仓中途才开始、中间漏一期、末尾没到：都算缺，不当 0', () => {
    const fills = [fill(1, 'buy', 1)]
    expect(fundingCharges(fills, day, rows.slice(2), 48 * HOUR)).toEqual({
      kind: 'missing',
      from: 16 * HOUR,
      need: HOUR,
    })
    expect(
      fundingCharges(
        fills,
        day,
        rows.filter((_, at) => at !== 2),
        48 * HOUR,
      ).kind,
    ).toBe('missing')
    expect(fundingCharges(fills, day, rows.slice(0, 5), 48 * HOUR).kind).toBe('missing')
    expect(fundingCharges(fills, day, [], 48 * HOUR)).toMatchObject({ kind: 'missing', from: null })
  })

  it('没盖住的那段空着仓就不算缺', () => {
    const fills = [fill(17, 'buy', 1), fill(26, 'sell', 1)]
    expect(fundingCharges(fills, day, rows.slice(2, 5), 48 * HOUR)).toMatchObject({
      kind: 'ok',
      charges: [{ bar: 24 }],
    })
    expect(fundingCharges([], day, [], 48 * HOUR)).toEqual({ kind: 'ok', charges: [] })
  })
})
