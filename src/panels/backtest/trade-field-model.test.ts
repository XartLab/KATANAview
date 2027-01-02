// SPDX-License-Identifier: AGPL-3.0-only
import { exitTrial } from '@katanaview/market/backtest-exit-trial'
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/sources/research'
import { endOf, marksOf, orderOf, placeOf, readingOf, scaleOf, snapRule, ticksOf, valueAt } from './trade-field-model'

const trade = (id: number, pnl: number, more: Partial<BacktestTrade> = {}): BacktestTrade => ({
  id,
  side: 'long',
  signal: 0,
  exitSignal: null,
  entryBar: id,
  entryTime: id,
  entryPrice: 100,
  exitBar: id + 1,
  exitTime: id + 1,
  exitPrice: 100 + pnl + 1,
  quantity: 1,
  commission: 1,
  pnl,
  maxRunup: 3,
  maxDrawdown: -2,
  open: false,
  ...more,
})
const off = { unit: 'percent', value: null } as const
const rowsOf = (trades: BacktestTrade[]) => exitTrial(trades, { open: [], high: [], low: [] }, off, off).rows

describe('复盘图的计算', () => {
  it('赚到价差却不够手续费的单独数，结论说是手续费吃掉的', () => {
    const trades = [trade(0, -0.5), trade(1, 0.2), trade(2, -0.4)]
    const rows = rowsOf(trades)
    const reading = readingOf(marksOf(trades, rows), rows)
    expect(reading).toMatchObject({ count: 3, commission: 3, eaten: 2, verdict: 'feeAte' })
    expect(reading.gross).toBeCloseTo(2.3)
    expect(reading.net).toBeCloseTo(-0.7)
  })

  it('不算手续费也亏的，不怪手续费', () => {
    const trades = [trade(0, -5)]
    const rows = rowsOf(trades)
    expect(readingOf(marksOf(trades, rows), rows).verdict).toBe('noEdge')
  })

  it('一次进场分几次平，合成一根，手续费和金额加起来', () => {
    const point = { bar: 0 } as never
    const pine = { order: 7, entry: point, exit: point }
    const trades = [trade(0, 1, { pine }), trade(1, 2, { pine, maxRunup: 9 }), trade(2, -1, { open: true })]
    const rows = rowsOf(trades)
    const [mark, ...rest] = marksOf(trades, rows)
    expect(rest).toHaveLength(0)
    expect(mark).toMatchObject({ notional: 200, commission: 2, high: 9, fee: 1 })
    expect(endOf(mark!, rows[0]!.actual)).toBeCloseTo(2.5)
  })

  it('位置和百分比互相换得回来，平仓点都在范围里', () => {
    const trades = [trade(0, 20), trade(1, -6)]
    const rows = rowsOf(trades)
    const marks = marksOf(trades, rows)
    const scale = scaleOf(marks, rows)
    for (const value of [scale.up, 0.3, 0, -0.3, -scale.down])
      expect(valueAt(scale, placeOf(scale, value))).toBeCloseTo(value)
    rows.forEach((row, index) => {
      const end = endOf(marks[index]!, row.actual)
      expect(end).toBeLessThan(scale.up)
      expect(end).toBeGreaterThan(-scale.down)
    })
    const places = ticksOf(scale, 300).map((value) => placeOf(scale, value) * 300)
    places.sort((a, b) => a - b)
    places.slice(1).forEach((place, index) => expect(place - places[index]!).toBeGreaterThanOrEqual(22))
  })

  it('止损线拖过零线停在最小一格，拖回边上才是关', () => {
    expect(snapRule(-0.4, 2)).toBe(0.01)
    expect(snapRule(0.237, 2)).toBe(0.24)
    expect(snapRule(1.33, 2)).toBe(1.35)
    expect(snapRule(1.99, 2)).toBe(0)
  })

  it('按盈亏排，从亏得最多到赚得最多', () => {
    expect(orderOf(rowsOf([trade(0, 2), trade(1, -3), trade(2, 1)]), 'pnl')).toEqual([1, 2, 0])
  })
})
