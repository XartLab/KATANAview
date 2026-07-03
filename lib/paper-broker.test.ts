// paper-broker.ts 覆盖：fixture 确定性（同 seed 同输出）+ 盈亏计算纯函数。
import { describe, expect, it } from 'vitest'
import {
  computePositionPnl,
  generatePaperBrokerFixture,
  sumPositionsPnl,
  type Position,
} from './paper-broker'

describe('generatePaperBrokerFixture determinism', () => {
  it('same seed + same nowMs produces byte-identical output', () => {
    const a = generatePaperBrokerFixture('seed-A', 1_000_000)
    const b = generatePaperBrokerFixture('seed-A', 1_000_000)
    expect(a).toEqual(b)
  })

  it('different seeds produce different position values', () => {
    const a = generatePaperBrokerFixture('seed-A', 1_000_000)
    const b = generatePaperBrokerFixture('seed-B', 1_000_000)
    expect(a.positions).not.toEqual(b.positions)
  })

  it('produces non-empty positions/orders/fills and a well-formed account', () => {
    const fixture = generatePaperBrokerFixture('seed-shape')
    expect(fixture.positions.length).toBeGreaterThan(0)
    expect(fixture.orders.length).toBeGreaterThan(0)
    expect(fixture.fills.length).toBeGreaterThan(0)
    for (const p of fixture.positions) {
      expect(p.symbol).toBeTruthy()
      expect(p.qty).toBeGreaterThan(0)
      expect(['long', 'short']).toContain(p.side)
    }
    for (const o of fixture.orders) {
      expect(['buy', 'sell']).toContain(o.side)
      expect(['limit', 'market', 'stop']).toContain(o.type)
      expect(o.status).toBe('working')
      if (o.type === 'market') expect(o.price).toBeUndefined()
      else expect(o.price).toBeGreaterThan(0)
    }
    for (const f of fixture.fills) {
      expect(f.qty).toBeGreaterThan(0)
      expect(f.price).toBeGreaterThan(0)
      expect(f.commission).toBeGreaterThanOrEqual(0)
    }
    expect(fixture.account.equity).toBeGreaterThan(0)
    expect(fixture.account.currency).toBe('USD')
  })

  it('fills are sorted newest-first by filledAt', () => {
    const fixture = generatePaperBrokerFixture('seed-sort-order')
    const times = fixture.fills.map((f) => f.filledAt)
    const sorted = [...times].sort().reverse()
    expect(times).toEqual(sorted)
  })
})

describe('computePositionPnl (pure function)', () => {
  const longPos: Position = {
    symbol: 'TEST',
    name: '测试多头',
    side: 'long',
    qty: 100,
    avgCost: 50,
    last: 50,
    marginUsed: 500,
    openedAt: '2026-01-01T00:00:00.000Z',
  }

  const shortPos: Position = { ...longPos, side: 'short' }

  it('long position: price up = profit', () => {
    const result = computePositionPnl(longPos, 55)
    expect(result.pnl).toBeCloseTo((55 - 50) * 100, 6)
    expect(result.pnl).toBeGreaterThan(0)
    expect(result.pnlPct).toBeCloseTo(10, 6)
    expect(result.marketValue).toBeCloseTo(55 * 100, 6)
  })

  it('long position: price down = loss', () => {
    const result = computePositionPnl(longPos, 45)
    expect(result.pnl).toBeLessThan(0)
    expect(result.pnlPct).toBeCloseTo(-10, 6)
  })

  it('short position: price up = loss (inverted vs long)', () => {
    const result = computePositionPnl(shortPos, 55)
    expect(result.pnl).toBeLessThan(0)
    expect(result.pnlPct).toBeCloseTo(-10, 6)
  })

  it('short position: price down = profit (inverted vs long)', () => {
    const result = computePositionPnl(shortPos, 45)
    expect(result.pnl).toBeGreaterThan(0)
    expect(result.pnlPct).toBeCloseTo(10, 6)
  })

  it('price unchanged = zero pnl', () => {
    const result = computePositionPnl(longPos, 50)
    expect(result.pnl).toBe(0)
    expect(result.pnlPct).toBe(0)
  })

  it('does not mutate the input position', () => {
    const original = { ...longPos }
    computePositionPnl(longPos, 999)
    expect(longPos).toEqual(original)
  })

  it('zero avgCost does not divide by zero (pnlPct falls back to 0)', () => {
    const zeroCost: Position = { ...longPos, avgCost: 0 }
    const result = computePositionPnl(zeroCost, 10)
    expect(result.pnlPct).toBe(0)
    expect(Number.isFinite(result.pnlPct)).toBe(true)
  })
})

describe('sumPositionsPnl (pure function)', () => {
  it('sums pnl across positions', () => {
    const positions = [
      computePositionPnl(
        { symbol: 'A', name: 'A', side: 'long', qty: 10, avgCost: 10, last: 10, marginUsed: 10, openedAt: '' },
        12,
      ),
      computePositionPnl(
        { symbol: 'B', name: 'B', side: 'short', qty: 5, avgCost: 20, last: 20, marginUsed: 10, openedAt: '' },
        18,
      ),
    ]
    // A(long): (12-10)*10=20; B(short): (20-18)*5*-1=-10 → 期望值直接从各自 pnl 相加得出，不重复硬编码算式
    const expected = positions.reduce((a, p) => a + p.pnl, 0)
    expect(sumPositionsPnl(positions)).toBeCloseTo(expected, 6)
  })

  it('empty array sums to zero', () => {
    expect(sumPositionsPnl([])).toBe(0)
  })
})
