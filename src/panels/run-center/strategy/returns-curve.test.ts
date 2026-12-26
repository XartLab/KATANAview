// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { deepestDrawdown, drawdownAt, inRange, keptPick, returnsCurve, type CurveTrade } from './returns-curve'

const trade = (id: string, openTime: number, closeTime: number, net: string): CurveTrade => ({
  id,
  openTime,
  closeTime,
  net: dec(net),
})
// 累计：+5 → +2（回撤 -3）→ -1（回撤 -6）→ +6（新高）→ +4（回撤 -2）
const trades = [
  trade('a', 0, 10, '5'),
  trade('b', 11, 20, '-3'),
  trade('c', 21, 30, '-3'),
  trade('d', 31, 40, '7'),
  trade('e', 41, 50, '-2'),
]
const { points, tradeIds } = returnsCurve(trades, 'USDT', (i) => `第 ${i} 笔`)

describe('收益/回撤曲线', () => {
  it('换到另一段：展开的那笔平仓不在里面就收起，在里面的留着', () => {
    const rows = trades.map((row) => ({ trip: { id: row.id }, closeTime: row.closeTime }))
    expect(keptPick(rows, { from: 20, to: 30 }, 'b')).toBe('b')
    expect(keptPick(rows, { from: 31, to: 50 }, 'b')).toBeNull()
    expect(keptPick(rows, null, 'b')).toBe('b')
    expect(keptPick(rows, { from: 20, to: 30 }, null)).toBeNull()
  })

  it('起点是第一笔开仓时的 0，之后每笔平仓一个点，回撤离此前高点算', () => {
    expect(points.map((p) => [p.time, p.equity, p.drawdown])).toEqual([
      [0, 0, 0],
      [10, 5, 0],
      [20, 2, -3],
      [30, -1, -6],
      [40, 6, 0],
      [50, 4, -2],
    ])
    expect(tradeIds).toEqual([null, 'a', 'b', 'c', 'd', 'e'])
    expect(points[3].drawdownText).toBe('−6.00')
  })

  it('点在回撤中间，选中整段：高点之后第一笔到回到高点那笔', () => {
    expect(drawdownAt(points, 3)).toEqual({ from: 20, to: 30 })
    expect(drawdownAt(points, 2)).toEqual({ from: 20, to: 30 })
    expect(drawdownAt(points, 5)).toEqual({ from: 50, to: 50 })
  })

  it('点在高点上，选紧接着的那一段；点在最后的高点后面没有回撤就是 null', () => {
    expect(drawdownAt(points, 1)).toEqual({ from: 20, to: 30 })
    expect(drawdownAt(points, 4)).toEqual({ from: 50, to: 50 })
    expect(drawdownAt(points.slice(0, 2), 1)).toBeNull()
  })

  it('最深的一段回撤', () => {
    expect(deepestDrawdown(points)).toEqual({ from: 20, to: 30 })
    expect(deepestDrawdown(points.slice(0, 2))).toBeNull()
  })

  it('区间含两头；没有区间就都在', () => {
    expect(inRange(20, { from: 20, to: 30 })).toBe(true)
    expect(inRange(31, { from: 20, to: 30 })).toBe(false)
    expect(inRange(31, null)).toBe(true)
  })

  it('没有已平仓交易就没有曲线', () => {
    expect(returnsCurve([], 'USDT', () => '').points).toEqual([])
  })
})
