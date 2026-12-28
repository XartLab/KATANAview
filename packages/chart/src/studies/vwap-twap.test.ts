// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { VWAP_TWAP } from './vwap-twap'

const bar = (time: number, price: number, volume: number): Bar => ({
  time,
  open: price,
  high: price,
  low: price,
  close: price,
  volume,
})

describe('VWAP/TWAP 指标数值稳定性与周期切分', () => {
  it('高基数窄幅品种（如 BTC 100000 ± 0.01）标准差带不因平方相减失真', () => {
    const t0 = Date.UTC(2026, 0, 5, 0, 0)
    const bars = Array.from({ length: 2000 }, (_, i) => bar(t0 + i * 1000, 100_000 + (i % 2 === 0 ? 0.01 : -0.01), 2))
    const out = VWAP_TWAP.compute(
      bars,
      { source: 'close', anchor: 'day', band1: 1, band2: 2 },
      { tick: 0.01, visible: null },
    )
    const vwap = out.plots.find((p) => p.key === 'vwap')!.values
    const upper1 = out.plots.find((p) => p.key === 'upper1')!.values
    const lower2 = out.plots.find((p) => p.key === 'lower2')!.values
    const last = bars.length - 1
    expect(vwap[last]).toBeCloseTo(100_000, 9)
    expect(upper1[last]! - vwap[last]!).toBeCloseTo(0.01, 9)
    expect(vwap[last]! - lower2[last]!).toBeCloseTo(0.02, 9)
  })

  it('跨 UTC 日切周期清零，零成交量柱不破坏已有均价与方差', () => {
    const d1 = Date.UTC(2026, 0, 5, 0, 0)
    const d2 = Date.UTC(2026, 0, 6, 0, 0)
    const bars = [
      bar(d1, 100, 0),
      bar(d1 + 60_000, 102, 2),
      bar(d1 + 120_000, 104, 0),
      bar(d1 + 180_000, 106, 2),
      bar(d2, 200, 3),
    ]
    const out = VWAP_TWAP.compute(
      bars,
      { source: 'close', anchor: 'day', band1: 1, band2: 0 },
      { tick: 0.01, visible: null },
    )
    const vwap = out.plots.find((p) => p.key === 'vwap')!.values
    const upper1 = out.plots.find((p) => p.key === 'upper1')!.values
    expect(vwap[0]).toBeNull()
    expect(vwap[1]).toBeCloseTo(102, 10)
    expect(vwap[2]).toBeCloseTo(102, 10)
    expect(vwap[3]).toBeCloseTo(104, 10)
    expect(upper1[3]! - vwap[3]!).toBeCloseTo(2, 10)
    expect(vwap[4]).toBeCloseTo(200, 10)
    expect(upper1[4]! - vwap[4]!).toBeCloseTo(0, 10)
  })
})
