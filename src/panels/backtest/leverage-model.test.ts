// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { borrowed, leverageOf, times } from './leverage-model'

const fill = (bar: number, side: 'buy' | 'sell', qty: number) => ({ bar, side, qty }) as never

describe('杠杆', () => {
  it('持仓市值 ÷ 当时的权益；空仓的不算进平均；空单一样算；亏光那根跳过', () => {
    const fills = [fill(1, 'buy', 1), fill(3, 'sell', 1), fill(4, 'sell', 2)]
    const equity = [1000, 1000, 500, 500, 1000, 0]
    expect(leverageOf({ fills, equity }, [100, 1000, 1500, 9, 2000, 9])).toEqual({ avg: 8 / 3, peak: 4 })
    expect(leverageOf({ fills: [], equity }, [])).toBeNull()
  })

  it('超过 1 倍就提醒，按没取整的数判，写出来也看得出超过；开盘差一跳的 1.000002 倍不算', () => {
    expect(borrowed({ avg: 1, peak: 1.0005 })).toBe(true)
    expect(borrowed({ avg: 1, peak: 1.000002 })).toBe(false)
    expect([times(1.0005), times(1.004), times(1.06), times(1)]).toEqual(['1.0005', '1.004', '1.1', '1.0'])
    expect([times(0.034), times(4.93)]).toEqual(['0.03', '4.9'])
  })
})
