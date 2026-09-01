// IxIndicatorsAdapter 对拍：固定已知序列 + 手算/权威参考值断言，覆盖 issue #19 验收标准
// "指标计算纯函数至少 6 组对拍用例"。数值容差用 toBeCloseTo（浮点递推误差）。
import { describe, expect, it } from 'vitest'
import { calcATR, calcBOLL, calcEMA, calcMACD, calcROC, calcRSI, calcSMA, calcVWAP } from './ixjb94-adapter'

// 10 个递增收盘价，SMA/EMA 手算简单，是最基础的对拍锚点
const CLOSES_10 = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]

describe('calcSMA', () => {
  it('period=3 matches hand-computed rolling average, left-padded with NaN', () => {
    const out = calcSMA(CLOSES_10, 3)
    expect(out).toHaveLength(CLOSES_10.length)
    expect(out[0]).toBeNaN()
    expect(out[1]).toBeNaN()
    // (10+11+12)/3 = 11
    expect(out[2]).toBeCloseTo(11, 6)
    // (17+18+19)/3 = 18
    expect(out[9]).toBeCloseTo(18, 6)
  })

  it('period=1 equals the source series exactly (no smoothing)', () => {
    const out = calcSMA(CLOSES_10, 1)
    expect(out).toEqual(CLOSES_10)
  })
})

describe('calcEMA', () => {
  it('period=3 seeds on first value then recurses with alpha=2/(period+1)', () => {
    const out = calcEMA(CLOSES_10, 3)
    expect(out).toHaveLength(CLOSES_10.length)
    // ixjb94 EMA seeds ema[0] = source[0], no NaN padding needed (output already full length)
    expect(out[0]).toBeCloseTo(10, 6)
    const alpha = 2 / (3 + 1)
    let expected = CLOSES_10[0]
    for (let i = 1; i < CLOSES_10.length; i++) {
      expected = (CLOSES_10[i] - expected) * alpha + expected
    }
    expect(out[out.length - 1]).toBeCloseTo(expected, 6)
  })
})

describe('calcRSI', () => {
  it('strictly increasing series (no losses) saturates at RSI=100', () => {
    const out = calcRSI(CLOSES_10, 5)
    const lastValid = out[out.length - 1]
    expect(lastValid).toBeCloseTo(100, 6)
  })

  it('strictly decreasing series (no gains) saturates at RSI=0', () => {
    const decreasing = [...CLOSES_10].reverse()
    const out = calcRSI(decreasing, 5)
    const lastValid = out[out.length - 1]
    expect(lastValid).toBeCloseTo(0, 6)
  })

  it('flat series (no change) yields NaN (0/0 gain-loss ratio, no divide-by-zero guard in vendor lib)', () => {
    const flat = new Array(10).fill(15)
    const out = calcRSI(flat, 5)
    const lastValid = out[out.length - 1]
    expect(lastValid).toBeNaN()
  })
})

describe('calcMACD', () => {
  it('returns three equal-length series aligned to input length', () => {
    const result = calcMACD(CLOSES_10, 3, 6, 2)
    expect(result.macd).toHaveLength(CLOSES_10.length)
    expect(result.signal).toHaveLength(CLOSES_10.length)
    expect(result.histogram).toHaveLength(CLOSES_10.length)
  })

  it('histogram equals macd minus signal at every valid (non-NaN) index', () => {
    const result = calcMACD(CLOSES_10, 3, 6, 2)
    for (let i = 0; i < CLOSES_10.length; i++) {
      const m = result.macd[i]
      const s = result.signal[i]
      const h = result.histogram[i]
      if (Number.isNaN(m) || Number.isNaN(s)) {
        continue
      }
      expect(h).toBeCloseTo(m - s, 6)
    }
  })
})

describe('calcBOLL', () => {
  it('middle band equals SMA of the same period', () => {
    const boll = calcBOLL(CLOSES_10, 5, 2)
    const sma = calcSMA(CLOSES_10, 5)
    for (let i = 0; i < CLOSES_10.length; i++) {
      if (Number.isNaN(boll.middle[i])) continue
      expect(boll.middle[i]).toBeCloseTo(sma[i], 6)
    }
  })

  it('upper band is always >= middle >= lower for a non-constant series', () => {
    const boll = calcBOLL(CLOSES_10, 5, 2)
    for (let i = 0; i < CLOSES_10.length; i++) {
      if (Number.isNaN(boll.middle[i])) continue
      expect(boll.upper[i]).toBeGreaterThanOrEqual(boll.middle[i])
      expect(boll.middle[i]).toBeGreaterThanOrEqual(boll.lower[i])
    }
  })

  it('bands collapse to the flat price for a constant series (zero stddev)', () => {
    const flat = new Array(10).fill(42)
    const boll = calcBOLL(flat, 5, 2)
    for (let i = 0; i < flat.length; i++) {
      if (Number.isNaN(boll.middle[i])) continue
      expect(boll.upper[i]).toBeCloseTo(42, 6)
      expect(boll.lower[i]).toBeCloseTo(42, 6)
    }
  })
})

describe('calcATR', () => {
  it('delegates to the synchronous ATR implementation and left-pads to source length', () => {
    const result = calcATR([11, 12, 13, 14, 15], [9, 10, 11, 12, 13], [10, 11, 12, 13, 14], 3)
    expect(result).toHaveLength(5)
    expect(result.slice(2)).toEqual([2, 2, 2])
    expect(Number.isNaN(result[0])).toBe(true)
    expect(Number.isNaN(result[1])).toBe(true)
  })
})

describe('calcROC', () => {
  it('delegates to the synchronous ROC implementation and left-pads to source length', () => {
    const result = calcROC([100, 110, 121, 133.1], 2)
    expect(result[2]).toBeCloseTo(0.21, 12)
    expect(result[3]).toBeCloseTo(0.21, 12)
    expect(Number.isNaN(result[0])).toBe(true)
    expect(Number.isNaN(result[1])).toBe(true)
  })
})

describe('calcVWAP', () => {
  it('constant price series yields VWAP equal to that price regardless of volume', () => {
    const highs = new Array(10).fill(20)
    const lows = new Array(10).fill(20)
    const closes = new Array(10).fill(20)
    const volumes = [1, 5, 2, 8, 3, 9, 1, 4, 6, 2]
    const out = calcVWAP(highs, lows, closes, volumes, 5)
    const lastValid = out[out.length - 1]
    expect(lastValid).toBeCloseTo(20, 6)
  })
})

describe('output length invariant across all indicators', () => {
  it('every series is left-padded to exactly the input length', () => {
    expect(calcSMA(CLOSES_10, 4)).toHaveLength(10)
    expect(calcEMA(CLOSES_10, 4)).toHaveLength(10)
    expect(calcRSI(CLOSES_10, 4)).toHaveLength(10)
    const macd = calcMACD(CLOSES_10, 3, 6, 2)
    expect(macd.macd).toHaveLength(10)
    const boll = calcBOLL(CLOSES_10, 4, 2)
    expect(boll.middle).toHaveLength(10)
  })
})
