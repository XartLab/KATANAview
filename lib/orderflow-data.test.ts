import { describe, expect, it } from 'vitest'
import {
  advanceFootprintBar,
  createRealL2Snapshot,
  genFootprintBars,
  mapSinaL2Snapshot,
  mapTdxL2Snapshot,
  parseL2Timestamp,
  summarizeRealL2,
} from './orderflow-data'

describe('real L2 canonical contract', () => {
  it('normalizes TDX object levels, derives best prices/spread/imbalance, and preserves provider time', () => {
    const snapshot = mapTdxL2Snapshot({
      bids: [{ price: '99.5', volume: 2 }, { price: 100, volume: '3' }],
      asks: [{ price: 101, volume: 5 }],
      ts: 1_700_000_000_123,
    })
    expect(snapshot).toMatchObject({
      bids: [[100, 3], [99.5, 2]],
      asks: [[101, 5]],
      bestBid: 100,
      bestAsk: 101,
      spread: 1,
      depthImbalancePct: expect.closeTo(5 / 10 * 100, 8),
      timestamp: 1_700_000_000_123,
      provenance: 'tdxcli-rs /quote',
    })
    expect(summarizeRealL2(snapshot)).toMatchObject({ bidDepth: 5, askDepth: 5, timestamp: 1_700_000_000_123 })
  })

  it('maps Sina Beijing wall-clock timestamps and does not use a client observation time', () => {
    const snapshot = mapSinaL2Snapshot({
      bids: [[100, 4]],
      asks: [[101, 6]],
      ts: '2026-01-02 09:30:00',
    })
    expect(snapshot.timestamp).toBe(Date.UTC(2026, 0, 2, 1, 30, 0))
    expect(snapshot.provenance).toBe('Sina hq quote')
    expect(parseL2Timestamp('09:30:00')).toBeNull()
  })

  it('returns explicit null metadata when a side or provider field is absent', () => {
    const snapshot = createRealL2Snapshot({ bids: [[100, 2]] })
    expect(snapshot).toMatchObject({ bestBid: 100, bestAsk: null, spread: null, depthImbalancePct: null, timestamp: null, provenance: null })
    expect(summarizeRealL2(snapshot)).toMatchObject({ bidDepth: 2, askDepth: null })
  })
})

describe('fixture footprint carries trades / dwellMs（CERE-328）', () => {
  it('genFootprintBars 每档 trades ≥ 1、dwellMs ∈ [0, 59000]，bar.trades = Σ；advanceFootprintBar 累加', () => {
    const bars = genFootprintBars('AAPL', 228, 0.02, 3, Date.UTC(2026, 0, 2, 1, 30))
    for (const b of bars) {
      let sum = 0
      for (const lv of b.levels) {
        expect(lv.trades).toBeGreaterThanOrEqual(1)
        expect(lv.dwellMs).toBeGreaterThanOrEqual(0)
        expect(lv.dwellMs).toBeLessThanOrEqual(59_000)
        sum += lv.trades ?? 0
      }
      expect(b.trades).toBe(sum)
    }
    const last = bars[bars.length - 1]
    const before = last.trades ?? 0
    advanceFootprintBar(last, last.close + 0.04, 0.02, 7)
    expect(last.trades ?? 0).toBeGreaterThan(before)
  })
})
