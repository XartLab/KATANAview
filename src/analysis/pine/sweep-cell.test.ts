// SPDX-License-Identifier: AGPL-3.0-only
import type { PineStrategy, PineStrategyTrade } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { sweepCell } from './sweep-cell'

const trade = (exitBar: number | null, profit: number): PineStrategyTrade =>
  ({ exit_bar: exitBar, profit }) as PineStrategyTrade

const strategy = (trades: PineStrategyTrade[]): PineStrategy => ({ trades }) as PineStrategy

describe('sweepCell 前后段切分', () => {
  it('按中点 K 线切分已平仓成交，忽略未平仓，两段净盈亏之和等于整段', () => {
    const cell = sweepCell(
      strategy([trade(10, 100), trade(40, -30), trade(50, 20), trade(80, -80), trade(null, 999)]),
      50,
    )
    expect(cell).toEqual({
      net: 10,
      trades: 4,
      drawdown: -90,
      first: { net: 70, trades: 2, drawdown: -30 },
      second: { net: -60, trades: 2, drawdown: -80 },
    })
    expect(cell!.first!.net + cell!.second!.net).toBe(cell!.net)
  })

  it('不传 splitBar 时不附带前后段，空策略返回 null', () => {
    expect(sweepCell(null)).toBeNull()
    expect(sweepCell(strategy([trade(5, 42)]))).toEqual({ net: 42, trades: 1, drawdown: 0 })
  })
})
