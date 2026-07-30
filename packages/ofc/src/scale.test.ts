import { describe, expect, it } from 'vitest'
import { deriveTick, niceSteps } from './scale'
import type { FootprintBar, FootprintLevel } from './types'

function bar(levels: FootprintLevel[]): FootprintBar {
  return {
    time: 0,
    open: 0,
    high: 0,
    low: 0,
    close: 0,
    levels,
    totalVolume: 0,
    delta: 0,
    bidVolume: 0,
    askVolume: 0,
    pocPrice: 0,
    pocVolume: 0,
  }
}

function level(price: number): FootprintLevel {
  return { price, bidVolume: 0, askVolume: 0 }
}

describe('deriveTick', () => {
  it('returns the min adjacent price gap from the newest bar with >= 2 levels', () => {
    const bars = [
      bar([level(100), level(100.5)]), // gap 0.5 (older, should be ignored)
      bar([level(10), level(10.1), level(10.25)]), // gaps 0.1 and 0.15 -> min 0.1
    ]
    expect(deriveTick(bars, 999, 1)).toBeCloseTo(0.1, 10)
  })

  it('skips a trailing in-progress bar with 0 or 1 levels and uses the older qualifying bar', () => {
    const bars = [
      bar([level(50), level(50.2), level(50.5)]), // gaps 0.2, 0.3 -> min 0.2
      bar([level(51)]), // only 1 level: in-progress bar, must be skipped
    ]
    expect(deriveTick(bars, 999, 1)).toBeCloseTo(0.2, 10)

    const barsZeroLevels = [
      bar([level(50), level(50.25)]), // gap 0.25
      bar([]), // 0 levels: must be skipped
    ]
    expect(deriveTick(barsZeroLevels, 999, 1)).toBeCloseTo(0.25, 10)
  })

  it('falls back to tickHint when no bar qualifies', () => {
    const bars = [bar([level(10)]), bar([])]
    expect(deriveTick(bars, 0.05, 1)).toBeCloseTo(0.05, 10)
  })

  it('falls back to fallback when tickHint is also invalid (0 / NaN / negative)', () => {
    const bars = [bar([level(10)]), bar([])]
    expect(deriveTick(bars, 0, 0.01)).toBeCloseTo(0.01, 10)
    expect(deriveTick(bars, NaN, 0.02)).toBeCloseTo(0.02, 10)
    expect(deriveTick(bars, -5, 0.03)).toBeCloseTo(0.03, 10)
  })

  it('falls back to fallback when bars array is empty', () => {
    expect(deriveTick([], 0, 0.07)).toBeCloseTo(0.07, 10)
  })

  it('ignores non-positive/duplicate-price gaps (d > 1e-9 guard) within the qualifying bar', () => {
    // Duplicate price (gap 0) must not win over the real positive gap.
    const bars = [bar([level(20), level(20), level(20.4)])]
    expect(deriveTick(bars, 999, 1)).toBeCloseTo(0.4, 10)
  })
})

describe('niceSteps', () => {
  it('produces ascending steps inside [lo, hi)', () => {
    const lo = 0
    const hi = 100
    const steps = niceSteps(lo, hi, 5)
    expect(steps.length).toBeGreaterThan(0)
    for (const s of steps) {
      expect(s).toBeGreaterThanOrEqual(lo)
      expect(s).toBeLessThan(hi)
    }
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]).toBeGreaterThan(steps[i - 1])
    }
  })

  it('picks a step size from the 1/2/2.5/5/10 magnitude ladder', () => {
    // span=100, count=5 -> raw=20 -> mag=10 -> ladder candidates [10,20,25,50,100], first >= 20 is 20
    const steps = niceSteps(0, 100, 5)
    if (steps.length >= 2) {
      const step = steps[1] - steps[0]
      expect(step).toBeCloseTo(20, 10)
    }
    // span=10, count=4 -> raw=2.5 -> mag=1 -> ladder [1,2,2.5,5,10], first >= 2.5 is 2.5
    const steps2 = niceSteps(0, 10, 4)
    if (steps2.length >= 2) {
      const step2 = steps2[1] - steps2[0]
      expect(step2).toBeCloseTo(2.5, 10)
    }
  })

  it('anchors steps to multiples of the chosen step size', () => {
    const steps = niceSteps(3, 103, 5) // same step=20 as above, lo=3 -> first multiple of 20 >= 3 is 20
    expect(steps[0]).toBeCloseTo(20, 10)
  })
})
