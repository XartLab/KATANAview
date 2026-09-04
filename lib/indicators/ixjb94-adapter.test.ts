// IxIndicatorsAdapter 对拍：固定已知序列 + 手算/权威参考值断言，覆盖 issue #19 验收标准
// "指标计算纯函数至少 6 组对拍用例"。数值容差用 toBeCloseTo（浮点递推误差）。
import { describe, expect, it } from 'vitest'
import {
  calcADX,
  calcATR,
  calcBOLL,
  calcCCI,
  calcEMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcROC,
  calcRSI,
  calcSMA,
  calcStochastic,
  calcVWAP,
  calcVWMA,
  calcWMA,
} from './ixjb94-adapter'

// 10 个递增收盘价，SMA/EMA 手算简单，是最基础的对拍锚点
const CLOSES_10 = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
const HIGHS_10 = CLOSES_10.map((close) => close + 1)
const LOWS_10 = CLOSES_10.map((close) => close - 1)
const VOLUMES_10 = [100, 120, 110, 140, 130, 160, 150, 180, 170, 200]

// 非单调固定序列：用于锁定 vendor 输出，而不是仅验证“能返回数组”。
const GOLDEN_HIGHS = [10, 12, 13, 15, 14, 16, 18, 17, 19, 20, 18, 21]
const GOLDEN_LOWS = [8, 9, 10, 11, 10, 12, 14, 13, 15, 16, 14, 17]
const GOLDEN_CLOSES = [9, 11, 12, 14, 11, 15, 17, 14, 18, 19, 15, 20]
const GOLDEN_VOLUMES = [100, 150, 120, 200, 180, 220, 250, 210, 300, 280, 190, 320]

function expectGoldenSeries(
  actual: number[],
  expected: number[],
  warmup: number,
): void {
  expect(actual).toHaveLength(GOLDEN_CLOSES.length)
  expect(actual.slice(0, warmup).every(Number.isNaN)).toBe(true)
  expected.forEach((value, index) => {
    expect(actual[warmup + index]).toBeCloseTo(value, 10)
  })
}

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
describe('calcADX/calcCCI/calcMFI/calcOBV/calcStochastic/calcVWMA/calcWMA', () => {
  it('returns bar-aligned series and preserves vendor stochastic multi-line shape', () => {
    expect(calcADX(HIGHS_10, LOWS_10, 3)).toHaveLength(10)
    expect(calcCCI(HIGHS_10, LOWS_10, CLOSES_10, 3)).toHaveLength(10)
    expect(calcMFI(HIGHS_10, LOWS_10, CLOSES_10, VOLUMES_10, 3)).toHaveLength(10)
    expect(calcOBV(CLOSES_10, VOLUMES_10)).toHaveLength(10)
    const stochastic = calcStochastic(HIGHS_10, LOWS_10, CLOSES_10, 3, 2, 2)
    expect(stochastic.k).toHaveLength(10)
    expect(stochastic.d).toHaveLength(10)
    expect(calcVWMA(CLOSES_10, VOLUMES_10, 3)).toHaveLength(10)
    expect(calcWMA(CLOSES_10, 3)).toHaveLength(10)
  })

  it('left-pads warmup windows with NaN while OBV remains available from its first bar', () => {
    expect(calcADX(HIGHS_10, LOWS_10, 3).slice(0, 3).every(Number.isNaN)).toBe(true)
    expect(calcCCI(HIGHS_10, LOWS_10, CLOSES_10, 3).slice(0, 2).every(Number.isNaN)).toBe(true)
    expect(calcMFI(HIGHS_10, LOWS_10, CLOSES_10, VOLUMES_10, 3).slice(0, 2).every(Number.isNaN)).toBe(true)
    expect(calcVWMA(CLOSES_10, VOLUMES_10, 3).slice(0, 2).every(Number.isNaN)).toBe(true)
    expect(calcWMA(CLOSES_10, 3).slice(0, 2).every(Number.isNaN)).toBe(true)
    expect(calcOBV(CLOSES_10, VOLUMES_10)[0]).toBe(0)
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

describe('golden numeric outputs for the remaining ixjb94 indicators', () => {
  it('matches the current vendor output on a fixed non-monotonic OHLCV sequence', () => {
    expectGoldenSeries(calcATR(GOLDEN_HIGHS, GOLDEN_LOWS, GOLDEN_CLOSES, 3), [
      2.666666666667,
      3.111111111111,
      3.407407407407,
      3.938271604938,
      3.958847736626,
      3.97256515775,
      4.3150434385,
      4.210028959,
      4.473352639333,
      4.982235092889,
    ], 2)

    expectGoldenSeries(calcROC(GOLDEN_CLOSES, 3), [
      0.555555555556,
      0,
      0.25,
      0.214285714286,
      0.272727272727,
      0.2,
      0.117647058824,
      0.071428571429,
      0.111111111111,
    ], 3)

    expectGoldenSeries(calcADX(GOLDEN_HIGHS, GOLDEN_LOWS, 3), [
      81.818181818182,
      77.878787878788,
      79.282375998794,
      66.130944075605,
      65.596305059412,
      68.0231959464,
      45.790381955687,
      46.828970186256,
    ], 4)

    expectGoldenSeries(calcCCI(GOLDEN_HIGHS, GOLDEN_LOWS, GOLDEN_CLOSES, 3), [
      -50,
      84.615384615385,
      90.909090909091,
      -36.363636363636,
      84.615384615385,
      73.684210526316,
      -100,
      73.684210526316,
    ], 4)

    expectGoldenSeries(
      calcMFI(GOLDEN_HIGHS, GOLDEN_LOWS, GOLDEN_CLOSES, GOLDEN_VOLUMES, 3),
      [
        100,
        65.945945945946,
        73.484848484848,
        77.508032845412,
        70.145395799677,
        75.087624696684,
        77.037773359841,
        77.63586275983,
        79.179295873164,
      ],
      3,
    )

    expectGoldenSeries(calcOBV(GOLDEN_CLOSES, GOLDEN_VOLUMES), [
      0,
      150,
      270,
      470,
      290,
      510,
      760,
      550,
      850,
      1130,
      940,
      1260,
    ], 0)

    const stochastic = calcStochastic(
      GOLDEN_HIGHS,
      GOLDEN_LOWS,
      GOLDEN_CLOSES,
      3,
      2,
      2,
    )
    expectGoldenSeries(stochastic.k, [
      51.666666666667,
      51.666666666667,
      85.416666666667,
      60.416666666667,
      58.333333333333,
      84.52380952381,
      51.190476190476,
      51.190476190476,
    ], 4)
    expectGoldenSeries(stochastic.d, [
      66.666666666667,
      51.666666666667,
      68.541666666667,
      72.916666666667,
      59.375,
      71.428571428571,
      67.857142857143,
      51.190476190476,
    ], 4)

    expectGoldenSeries(calcVWMA(GOLDEN_CLOSES, GOLDEN_VOLUMES, 3), [
      10.783783783784,
      12.531914893617,
      12.44,
      13.466666666667,
      14.661538461538,
      15.426470588235,
      16.565789473684,
      17.291139240506,
      17.623376623377,
      18.443037974684,
    ], 2)

    expectGoldenSeries(calcWMA(GOLDEN_CLOSES, 3), [
      11.166666666667,
      12.833333333333,
      12.166666666667,
      13.5,
      15.333333333333,
      15.166666666667,
      16.5,
      17.833333333333,
      16.833333333333,
      18.166666666667,
    ], 2)
  })

  it('matches rolling VWAP values rather than a session-wide cumulative VWAP', () => {
    const out = calcVWAP(
      GOLDEN_HIGHS,
      GOLDEN_LOWS,
      GOLDEN_CLOSES,
      GOLDEN_VOLUMES,
      3,
    )
    expectGoldenSeries(out, [
      10.540540540541,
      12.056737588652,
      12.333333333333,
      13.2,
      14.364102564103,
      15.171568627451,
      16.267543859649,
      16.978902953586,
      17.285714285714,
      18.097046413502,
    ], 2)

    const typicalPrices = GOLDEN_HIGHS.map((high, index) =>
      (high + GOLDEN_LOWS[index] + GOLDEN_CLOSES[index]) / 3,
    )
    const sessionThroughFourthBar =
      typicalPrices
        .slice(0, 4)
        .reduce((sum, price, index) => sum + price * GOLDEN_VOLUMES[index], 0) /
      GOLDEN_VOLUMES.slice(0, 4).reduce((sum, volume) => sum + volume, 0)
    expect(out[3]).not.toBeCloseTo(sessionThroughFourthBar, 10)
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
