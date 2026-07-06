// tape-live.ts 覆盖（P3）：A股符号判定 / TdxTick→TradePrint 映射（含中性方向回退）/
// 轮询增量去重（diffNewTicks）。真机 fetchAtrade 走 /api/atrade 由集成层验证，此处只测纯函数。
import { describe, expect, it } from 'vitest'
import type { TdxTick } from './tdx-serve'
import {
  diffNewTicks,
  isAShareSymbol,
  mapTdxTickToTradePrint,
  tapeTickKey,
} from './tape-live'

function tick(time: string, price: number, volume: number, direction: number): TdxTick {
  return { time, price, volume, direction }
}

describe('isAShareSymbol', () => {
  it('accepts .SS/.SZ/.BJ suffixes', () => {
    expect(isAShareSymbol('600519.SS')).toBe(true)
    expect(isAShareSymbol('000001.SZ')).toBe(true)
    expect(isAShareSymbol('830799.BJ')).toBe(true)
  })

  it('rejects non A-share symbols', () => {
    expect(isAShareSymbol('AAPL')).toBe(false)
    expect(isAShareSymbol('BTC-USD')).toBe(false)
    expect(isAShareSymbol('0700.HK')).toBe(false)
  })
})

describe('mapTdxTickToTradePrint', () => {
  it('maps direction 1 to buy and -1 to sell', () => {
    const buy = mapTdxTickToTradePrint(tick('09:31:02', 1206.5, 3, 1), 0)
    const sell = mapTdxTickToTradePrint(tick('09:31:03', 1206.4, 5, -1), 1)
    expect(buy.side).toBe('buy')
    expect(buy.price).toBe(1206.5)
    expect(buy.size).toBe(3)
    expect(buy.time).toBe('09:31:02')
    expect(sell.side).toBe('sell')
    expect(sell.size).toBe(5)
  })

  it('neutral direction (0) falls back to prevSide instead of hardcoding buy', () => {
    const neutralAfterSell = mapTdxTickToTradePrint(tick('09:31:04', 1206.4, 2, 0), 2, 'sell')
    expect(neutralAfterSell.side).toBe('sell')
    const neutralAfterBuy = mapTdxTickToTradePrint(tick('09:31:04', 1206.4, 2, 0), 2, 'buy')
    expect(neutralAfterBuy.side).toBe('buy')
  })

  it('neutral direction with no prevSide defaults to buy', () => {
    const first = mapTdxTickToTradePrint(tick('09:30:00', 1200, 1, 0), 0)
    expect(first.side).toBe('buy')
  })

  it('produces stable ids for identical ticks (cross-poll dedup key basis)', () => {
    const a = mapTdxTickToTradePrint(tick('09:31:02', 1206.5, 3, 1), 0)
    const b = mapTdxTickToTradePrint(tick('09:31:02', 1206.5, 3, 1), 0)
    expect(a.id).toBe(b.id)
  })
})

describe('tapeTickKey', () => {
  it('is stable for identical ticks and differs when any field changes', () => {
    const t1 = tick('09:31:02', 1206.5, 3, 1)
    const t2 = tick('09:31:02', 1206.5, 3, 1)
    const t3 = tick('09:31:02', 1206.5, 4, 1) // volume differs
    expect(tapeTickKey(t1)).toBe(tapeTickKey(t2))
    expect(tapeTickKey(t1)).not.toBe(tapeTickKey(t3))
  })
})

describe('diffNewTicks', () => {
  it('returns all ticks as new rows when knownKeys is empty, newest-first', () => {
    const ticks = [
      tick('09:30:00', 1200, 1, 1), // oldest (server order)
      tick('09:30:01', 1200.1, 2, -1),
      tick('09:30:02', 1200.2, 3, 1), // newest
    ]
    const { rows, keys } = diffNewTicks(ticks, new Set())
    expect(rows).toHaveLength(3)
    expect(keys).toHaveLength(3)
    // newest-first ordering (matches panel prints buffer convention)
    expect(rows[0].time).toBe('09:30:02')
    expect(rows[2].time).toBe('09:30:00')
    expect(rows[0].dir).toBe(1)
    expect(rows[1].dir).toBe(-1)
  })

  it('excludes ticks already present in knownKeys (poll-diff dedup)', () => {
    const ticks = [
      tick('09:30:00', 1200, 1, 1),
      tick('09:30:01', 1200.1, 2, -1),
    ]
    const knownKeys = new Set([tapeTickKey(ticks[0])])
    const { rows, keys } = diffNewTicks(ticks, knownKeys)
    expect(rows).toHaveLength(1)
    expect(rows[0].time).toBe('09:30:01')
    expect(keys).toHaveLength(1)
  })

  it('returns empty when nothing new (simulates a repeat poll against a frozen closed-market snapshot)', () => {
    const ticks = [tick('09:30:00', 1200, 1, 1), tick('09:30:01', 1200.1, 2, -1)]
    const knownKeys = new Set(ticks.map(tapeTickKey))
    const { rows, keys } = diffNewTicks(ticks, knownKeys)
    expect(rows).toHaveLength(0)
    expect(keys).toHaveLength(0)
  })

  it('carries side fallback continuity across neutral ticks within one diff batch', () => {
    // server order oldest->newest: buy, neutral, neutral, sell
    const ticks = [
      tick('09:30:00', 1200, 1, 1),
      tick('09:30:01', 1200, 1, 0),
      tick('09:30:02', 1200, 1, 0),
      tick('09:30:03', 1199.9, 1, -1),
    ]
    const { rows } = diffNewTicks(ticks, new Set())
    // rows are newest-first: sell, neutral(->buy carried fwd), neutral(->buy), buy
    expect(rows.map((r) => r.side)).toEqual(['sell', 'buy', 'buy', 'buy'])
    expect(rows.map((r) => r.dir)).toEqual([-1, 0, 0, 1])
  })
})
