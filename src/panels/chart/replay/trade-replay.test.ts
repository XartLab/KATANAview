// SPDX-License-Identifier: AGPL-3.0-only
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../../connections/sources/research'
import { replayFrame, tradeReplay } from './trade-replay'

const settings = { barType: 'time', timeframe: 'M1' }
const bars = simBars(SIM_INSTRUMENTS[0], 'M1', { now: Date.UTC(2026, 9, 8, 3), limit: 10 })
const trade: BacktestTrade = {
  id: 4,
  side: 'short',
  signal: 0,
  exitSignal: 1,
  entryBar: 0,
  entryTime: bars[4].time + 500,
  entryPrice: bars[4].open,
  exitBar: 3,
  exitTime: bars[7].time + 100,
  exitPrice: bars[7].close,
  quantity: 0.00000001,
  commission: 0,
  pnl: -0.00000001,
  maxRunup: 0,
  maxDrawdown: 0,
  open: false,
}

describe('单笔回放', () => {
  it('标签按主图精度显示，不改变原始成交价', () => {
    const exitPrice = 54644.200000000004
    const replay = tradeReplay(bars, settings, { ...trade, exitPrice })!
    const fill = replayFrame(replay, replay.end, 1).fills[1]
    expect(fill.price).toBe(exitPrice)
    expect(fill.text?.replaceAll(',', '')).toBe('54644.2')
  })

  it('逐根露出主图上的真实行情，按成交时间定位，不沿用报告下标，退回进场前清掉开平信息', () => {
    const replay = tradeReplay(bars, settings, trade)!
    const first = replayFrame(replay, 0)
    expect(first.bars).toEqual(bars.slice(0, 3))
    expect(first.fills).toEqual([])
    expect(replayFrame(replay, 1).bars.at(-1)).toEqual(bars[3])
    expect(replayFrame(replay, 2).fills).toMatchObject([{ side: 'sell', price: trade.entryPrice }])
    expect(replayFrame(replay, replay.end - 1).link).toBeNull()
    const last = replayFrame(replay, replay.end)
    expect(last.bars).toEqual(bars.slice(0, 8))
    expect(last.fills).toMatchObject([{ side: 'sell' }, { side: 'buy', price: trade.exitPrice }])
    expect(last.link).toMatchObject({ fromTime: trade.entryTime, toTime: trade.exitTime, profit: false })
    expect(replayFrame(replay, 0)).toEqual(first)
    expect(bars).toHaveLength(10)
  })

  it('第一根内开平也先显示开仓，下一步才显示当根收盘与平仓结果', () => {
    const entryTime = bars[0].time + 10
    const replay = tradeReplay(bars, settings, { ...trade, side: 'long', entryTime, exitTime: entryTime + 100 })!
    expect(replay.end).toBe(1)
    const first = replayFrame(replay, 0)
    expect(first.bars).toEqual([])
    expect(first.fills).toMatchObject([{ side: 'buy' }])
    expect(first.link).toBeNull()
    const last = replayFrame(replay, 1)
    expect(last.bars).toEqual([bars[0]])
    expect(last.fills).toMatchObject([{ side: 'buy' }, { side: 'sell' }])
    expect(last.link).not.toBeNull()
  })

  it('时间戳正好在开盘边界时归入新的一根', () => {
    const replay = tradeReplay(bars, settings, { ...trade, entryTime: bars[0].time, exitTime: bars[1].time })!
    expect(replayFrame(replay, 0).bars).toEqual([bars[0]])
    expect(replayFrame(replay, 1).bars).toEqual([bars[0], bars[1]])
  })

  it('开平不全、时间倒置或行情缺口时，不用相邻 K 线替代', () => {
    expect(tradeReplay([], settings, trade)).toBeNull()
    expect(tradeReplay(bars.slice(5), settings, trade)).toBeNull()
    expect(tradeReplay(bars.slice(0, 7), settings, trade)).toBeNull()
    expect(
      tradeReplay(
        bars.filter((_, i) => i !== 4),
        settings,
        trade,
      ),
    ).toBeNull()
    expect(tradeReplay(bars, settings, { ...trade, exitTime: null, exitPrice: null, open: true })).toBeNull()
    expect(tradeReplay(bars, settings, { ...trade, exitTime: trade.entryTime - 1 })).toBeNull()
  })
})
