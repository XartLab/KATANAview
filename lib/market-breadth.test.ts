import { describe, expect, it } from 'vitest'
import type { Quote } from './market-data'
import {
  applyScreenerStrategies,
  boardOf,
  buildScreenerRows,
  computeBoardBreadth,
  computeBreadth,
  filterScreenerRows,
  pctChange,
  sortScreenerRows,
} from './market-breadth'

function q(symbol: string, price: number, prevClose: number, volume = 1000): Quote {
  return { symbol, name: symbol, market: 'SSE', price, prevClose, open: prevClose, high: price, low: price, volume, universe: 'cn' }
}

describe('pctChange', () => {
  it('computes real percent change from price/prevClose', () => {
    expect(pctChange(q('600519.SS', 110, 100))).toBeCloseTo(10, 5)
    expect(pctChange(q('600519.SS', 90, 100))).toBeCloseTo(-10, 5)
  })
  it('treats non-positive prevClose as 0% (no divide-by-zero garbage)', () => {
    expect(pctChange(q('X', 10, 0))).toBe(0)
  })
})

describe('buildScreenerRows', () => {
  it('does not fabricate rsi/turnover — leaves them null when unknown', () => {
    const rows = buildScreenerRows([q('600519.SS', 110, 100)])
    expect(rows[0].rsi).toBeNull()
    expect(rows[0].turnover).toBeNull()
    expect(rows[0].pct).toBeCloseTo(10, 5)
  })
})

describe('filterScreenerRows', () => {
  const rows = buildScreenerRows([
    q('A', 105, 100), // +5%
    q('B', 95, 100), // -5%
    q('C', 100, 100), // 0%
    q('D', 106, 100), // +6% -> overbought threshold
    q('E', 94, 100), // -6% -> oversold threshold
  ])

  it('all returns everything', () => {
    expect(filterScreenerRows(rows, 'all')).toHaveLength(5)
  })
  it('gainers keeps pct > 0', () => {
    expect(filterScreenerRows(rows, 'gainers').map((r) => r.q.symbol)).toEqual(['A', 'D'])
  })
  it('losers keeps pct < 0', () => {
    expect(filterScreenerRows(rows, 'losers').map((r) => r.q.symbol)).toEqual(['B', 'E'])
  })
  it('oversold keeps pct <= -5', () => {
    expect(filterScreenerRows(rows, 'oversold').map((r) => r.q.symbol)).toEqual(['B', 'E'])
  })
  it('overbought keeps pct >= 5', () => {
    expect(filterScreenerRows(rows, 'overbought').map((r) => r.q.symbol)).toEqual(['A', 'D'])
  })
})

describe('applyScreenerStrategies', () => {
  const rows = buildScreenerRows([
    q('M', 105, 100, 3000),
    q('R', 97, 100, 900),
    q('V', 101, 100, 2000),
    q('F', 100, 100, 50),
  ])

  it('applies one strategy and keeps the source order', () => {
    expect(applyScreenerStrategies(rows, ['momentum']).map((row) => row.q.symbol)).toEqual(['M'])
  })

  it('supports AND and OR composition without mutating rows', () => {
    expect(applyScreenerStrategies(rows, ['momentum', 'volume'], 'and').map((row) => row.q.symbol)).toEqual(['M'])
    expect(applyScreenerStrategies(rows, ['reversal', 'volume'], 'or').map((row) => row.q.symbol)).toEqual(['M', 'R'])
    expect(rows.map((row) => row.q.symbol)).toEqual(['M', 'R', 'V', 'F'])
  })
})

describe('sortScreenerRows', () => {
  const rows = buildScreenerRows([
    q('A', 105, 100), // +5%
    q('B', 95, 100), // -5%
    q('C', 130, 100), // +30%
  ])

  it('sorts by pct desc by default', () => {
    expect(sortScreenerRows(rows, 'pct').map((r) => r.q.symbol)).toEqual(['C', 'A', 'B'])
  })
  it('sorts by pct asc', () => {
    expect(sortScreenerRows(rows, 'pct', 'asc').map((r) => r.q.symbol)).toEqual(['B', 'A', 'C'])
  })
  it('sorts by price', () => {
    expect(sortScreenerRows(rows, 'price').map((r) => r.q.symbol)).toEqual(['C', 'A', 'B'])
  })
  it('sorts by symbol asc', () => {
    expect(sortScreenerRows(rows, 'symbol', 'asc').map((r) => r.q.symbol)).toEqual(['A', 'B', 'C'])
  })
  it('does not mutate the input array', () => {
    const copy = rows.slice()
    sortScreenerRows(rows, 'pct')
    expect(rows).toEqual(copy)
  })
})

describe('computeBreadth', () => {
  it('counts advancers/decliners/unchanged from real prices', () => {
    const quotes = [
      q('A', 105, 100), // up
      q('B', 95, 100), // down
      q('C', 100, 100), // flat
      q('D', 111, 100), // limit up ~11%
      q('E', 89, 100), // limit down ~-11%
    ]
    const stats = computeBreadth(quotes)
    expect(stats.total).toBe(5)
    expect(stats.advancers).toBe(2) // A, D
    expect(stats.decliners).toBe(2) // B, E
    expect(stats.unchanged).toBe(1) // C
    expect(stats.limitUp).toBe(1)
    expect(stats.limitDown).toBe(1)
  })

  it('handles empty universe without NaN', () => {
    const stats = computeBreadth([])
    expect(stats.total).toBe(0)
    expect(stats.avgPct).toBe(0)
  })
})

describe('boardOf', () => {
  it('classifies SSE main board', () => {
    expect(boardOf('600519.SS')).toBe('沪主板')
  })
  it('classifies STAR market (688xxx.SS)', () => {
    expect(boardOf('688981.SS')).toBe('科创板')
  })
  it('classifies ChiNext (300/301xxx.SZ)', () => {
    expect(boardOf('300750.SZ')).toBe('创业板')
    expect(boardOf('301001.SZ')).toBe('创业板')
  })
  it('classifies SZSE main board', () => {
    expect(boardOf('000001.SZ')).toBe('深主板')
  })
  it('classifies Beijing exchange', () => {
    expect(boardOf('830799.BJ')).toBe('北交所')
  })
  it('falls back to other for unrecognized symbols', () => {
    expect(boardOf('AAPL')).toBe('其他')
  })
})

describe('computeBoardBreadth', () => {
  it('groups by board and omits empty boards', () => {
    const quotes = [
      q('600519.SS', 110, 100),
      q('688981.SS', 90, 100),
      q('000001.SZ', 100, 100),
      q('300750.SZ', 105, 100),
    ]
    const boards = computeBoardBreadth(quotes)
    const names = boards.map((b) => b.board)
    // 固定顺序：沪主板, 深主板, 创业板, 科创板, 北交所, 其他（跳过空桶）
    expect(names).toEqual(['沪主板', '深主板', '创业板', '科创板'])
    const sse = boards.find((b) => b.board === '沪主板')!
    expect(sse.total).toBe(1)
    expect(sse.advancers).toBe(1)
  })

  it('returns empty array for empty input', () => {
    expect(computeBoardBreadth([])).toEqual([])
  })
})
