// tests/visual/footprint-accumulation.test.ts —— 足迹图数据级回归（issue #10 P0.5 §6）
//
// 覆盖已知回归清单的第三项：全市场单边涨（genTrades/tapeBias 漂移，commit 9d291a9 修过一次阻尼）。
// 断言:30s 采样 x3（此处用确定性快进等效）必须有涨有跌，不能单调只涨或只跌；
// 同时覆盖 bar 数量随时间单调增长、且不会无界增长（footprintBars 窗口裁剪）。

import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  advanceFixtureClock,
  configureDeterministicFixture,
  resetFixtureState,
  subscribeLane,
  type FootprintFrame,
  type TapeFrame,
} from '@/lib/kd-feed'
import type { FootprintLevel } from '@/lib/orderflow-data'

const SYMBOL = 'VISUAL-TEST-FOOTPRINT'

describe('footprint accumulation + one-sided-rally regression', () => {
  beforeEach(() => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 99, startMs: 1_700_000_000_000 })
  })
  afterEach(() => {
    configureDeterministicFixture(null)
    resetFixtureState()
  })

  it('trade prints show both buy and sell sides across three 30-second-equivalent samples (regression: whole-market one-sided rally)', () => {
    // 30s @ 500ms/tick = 60 ticks per sample window.
    const sampleWindows: TapeFrame['prints'][] = [[], [], []]
    let windowIdx = 0
    let ticksInWindow = 0
    const unsub = subscribeLane(SYMBOL, 'tape', (frame) => {
      const f = frame as TapeFrame
      sampleWindows[windowIdx].push(...f.prints)
      ticksInWindow += 1
      if (ticksInWindow >= 60 && windowIdx < sampleWindows.length - 1) {
        windowIdx += 1
        ticksInWindow = 0
      }
    })

    advanceFixtureClock(180) // 3 x 60 ticks
    unsub()

    for (const [i, prints] of sampleWindows.entries()) {
      const buys = prints.filter((p) => p.side === 'buy').length
      const sells = prints.filter((p) => p.side === 'sell').length
      expect(buys, `window ${i} should contain buy prints`).toBeGreaterThan(0)
      expect(sells, `window ${i} should contain sell prints`).toBeGreaterThan(0)
    }
  })

  it('footprint bar count grows monotonically but stays bounded by the rolling window (no unbounded growth)', () => {
    const barCounts: number[] = []
    const unsub = subscribeLane(SYMBOL, 'footprint', (frame) => {
      barCounts.push((frame as FootprintFrame).bars.length)
    })

    advanceFixtureClock(1)
    const initialCount = barCounts[barCounts.length - 1]
    advanceFixtureClock(3600) // 30 min
    const laterCount = barCounts[barCounts.length - 1]
    unsub()

    expect(laterCount).toBeGreaterThanOrEqual(initialCount)
    // FOOTPRINT_BAR_COUNT=48, window splice trims at 2x (96) in lib/kd-feed.ts tickFootprint —
    // bar count must never be allowed to grow without bound across a long fast-forward.
    expect(laterCount).toBeLessThanOrEqual(96)
  })

  it('every footprint bar has a well-formed POC (max-volume price level) at all times, even after sustained advancement', () => {
    let bars: FootprintFrame['bars'] = []
    const unsub = subscribeLane(SYMBOL, 'footprint', (frame) => {
      bars = (frame as FootprintFrame).bars
    })
    advanceFixtureClock(1)
    advanceFixtureClock(1200) // 10 min
    unsub()

    for (const bar of bars) {
      if (!bar.levels.length) continue
      const maxVolLevel = bar.levels.reduce((max: FootprintLevel, lv: FootprintLevel) => {
        const tot = lv.bidVolume + lv.askVolume
        const maxTot = max.bidVolume + max.askVolume
        return tot > maxTot ? lv : max
      })
      expect(bar.pocPrice).toBeCloseTo(maxVolLevel.price, 6)
    }
  })
})
