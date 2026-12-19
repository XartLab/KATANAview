// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { RULES, ratingRow, ratingZone, technicalRating } from './technical-rating'

// 金样例：判定规则逐条对 TradingView 帮助中心「Technical Ratings」的写法（2026-12-05 读）；整条链用直线涨跌的 K 线手算。

/** 收盘价每根涨 slope 的直线，高低各离收盘 1。 */
function line(count: number, slope: number, start = 500): Bar[] {
  return Array.from({ length: count }, (_, i) => {
    const close = start + slope * i
    return {
      time: 1_700_000_000_000 + i * 86_400_000,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1000,
    }
  })
}

describe('五档', () => {
  it('界照 ±0.1、±0.5：−0.5 与 0.5 归弱档，±0.1 归中性', () => {
    expect([-1, -0.51, -0.5, -0.11, -0.1, 0, 0.1, 0.11, 0.5, 0.51, 1].map(ratingZone)).toEqual([
      0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 4,
    ])
  })
})

describe('判定规则', () => {
  it('均线：在价下偏多、在价上偏空、相等中性', () => {
    expect([RULES.ma(9, 10), RULES.ma(11, 10), RULES.ma(10, 10)]).toEqual([1, -1, 0])
  })
  it('Ichimoku：四条全排成多头才偏多，全反过来才偏空', () => {
    expect(RULES.ichimoku({ b: 1, a: 2, base: 3, conv: 4, close: 5 })).toBe(1)
    expect(RULES.ichimoku({ b: 5, a: 4, base: 3, conv: 2, close: 1 })).toBe(-1)
    // 价没站上转换线：不算。
    expect(RULES.ichimoku({ b: 1, a: 2, base: 3, conv: 4, close: 3.9 })).toBe(0)
  })
  it('RSI：低于 30 且回升偏多，高于 70 且回落偏空', () => {
    expect([RULES.rsi(25, 20), RULES.rsi(25, 28), RULES.rsi(75, 80), RULES.rsi(75, 72), RULES.rsi(50, 40)]).toEqual([
      1, 0, -1, 0, 0,
    ])
  })
  it('Stoch：K、D 都低于 20 且 K > D 偏多，都高于 80 且 K < D 偏空', () => {
    expect([RULES.stoch(15, 10), RULES.stoch(15, 25), RULES.stoch(85, 90), RULES.stoch(85, 75)]).toEqual([1, 0, -1, 0])
  })
  it('CCI：低于 −100 且回升偏多，高于 100 且回落偏空', () => {
    expect([RULES.cci(-150, -200), RULES.cci(-150, -120), RULES.cci(150, 200), RULES.cci(150, 120)]).toEqual([
      1, 0, -1, 0,
    ])
  })
  it('ADX：方向线、强度过 20、ADX 走向三样都对上才算', () => {
    expect(RULES.adx({ adx: 25, prev: 24, plus: 30, minus: 10 })).toBe(1)
    expect(RULES.adx({ adx: 25, prev: 26, plus: 10, minus: 30 })).toBe(-1)
    expect(RULES.adx({ adx: 18, prev: 17, plus: 30, minus: 10 })).toBe(0)
    expect(RULES.adx({ adx: 25, prev: 26, plus: 30, minus: 10 })).toBe(0)
  })
  it('AO：上穿 0 或 0 上碟形偏多，下穿 0 或 0 下倒碟偏空', () => {
    expect(RULES.ao(1, -1, -2)).toBe(1)
    expect(RULES.ao(3, 2, 4)).toBe(1)
    expect(RULES.ao(3, 2, 1)).toBe(0)
    expect(RULES.ao(-1, 1, 2)).toBe(-1)
    expect(RULES.ao(-3, -2, -4)).toBe(-1)
  })
  it('Momentum 与 MACD：比上一根 / 比信号线', () => {
    expect([RULES.momentum(2, 1), RULES.momentum(1, 2), RULES.momentum(1, 1)]).toEqual([1, -1, 0])
    expect([RULES.macd(2, 1), RULES.macd(1, 2), RULES.macd(1, 1)]).toEqual([1, -1, 0])
  })
  it('Stoch RSI：只在下降趋势里给偏多、上升趋势里给偏空', () => {
    expect(RULES.stochRsi({ k: 15, d: 10, up: false, down: true })).toBe(1)
    expect(RULES.stochRsi({ k: 15, d: 10, up: true, down: false })).toBe(0)
    expect(RULES.stochRsi({ k: 85, d: 90, up: true, down: false })).toBe(-1)
    expect(RULES.stochRsi({ k: 85, d: 90, up: false, down: true })).toBe(0)
  })
  it('Williams %R：低于 −80 且回升偏多，高于 −20 且回落偏空', () => {
    expect([
      RULES.williamsR(-85, -90),
      RULES.williamsR(-85, -82),
      RULES.williamsR(-15, -10),
      RULES.williamsR(-50, -60),
    ]).toEqual([1, 0, -1, 0])
  })
  it('Bull Bear Power：上升趋势里空头力量为负且回升偏多，下降趋势里多头力量为正且回落偏空', () => {
    const base = { bull: 2, bullPrev: 3, bear: -1, bearPrev: -2 }
    expect(RULES.bbp({ ...base, up: true, down: false })).toBe(1)
    expect(RULES.bbp({ ...base, up: false, down: true })).toBe(-1)
    expect(RULES.bbp({ ...base, bear: -3, up: true, down: false })).toBe(0)
  })
  it('UO：高于 70 偏多，低于 30 偏空', () => {
    expect([RULES.uo(75), RULES.uo(25), RULES.uo(50), RULES.uo(70)]).toEqual([1, -1, 0, 0])
  })
})

describe('整条链', () => {
  it('直线上涨：12 条均线、VWMA 与 Ichimoku 偏多；Hull 在直线上没有滞后、正好等于收盘价算中性；均线组 14/15', () => {
    const result = technicalRating(line(300, 1))
    const ma = result.items.filter((one) => one.group === 'ma')
    expect(ma.filter((one) => one.verdict === 1).map((one) => one.key)).toHaveLength(14)
    expect(result.items.find((one) => one.key === 'hma')).toMatchObject({ verdict: 0, value: 799 })
    expect(result.ma).toMatchObject({ buy: 14, neutral: 1, sell: 0, used: 15, total: 15 })
    expect(result.ma.score).toBeCloseTo(14 / 15, 12)
    expect(result.items.find((one) => one.key === 'sma10')!.value).toBeCloseTo(799 - 4.5, 9)
  })

  it('Ichimoku 经图表包的真实计算：直线上涨偏多、直线下跌偏空，比的是 25 根之前算出的云（#2667 审查）', () => {
    // 手算：高低离收盘 1，Donchian 中值 = 收盘 − (周期 − 1)·斜率 / 2。当根：转换线 −4、基准线 −12.5；
    // 落在当根的云是 25 根之前算的：先行 A = −25 − 8.25 = −33.25，先行 B = −25 − 25.5 = −50.5。
    // 四条排成 价 > 转换线 > 基准线 > 先行 A > 先行 B，偏多；拿当根算出的先行 A（−8.25）比就永远不成立。
    const up = technicalRating(line(300, 1)).items.find((one) => one.key === 'ichimoku')!
    expect(up).toMatchObject({ verdict: 1, value: 799 - 12.5 })
    const down = technicalRating(line(300, -1, 1000)).items.find((one) => one.key === 'ichimoku')!
    expect(down).toMatchObject({ verdict: -1, value: 701 + 12.5 })
    // 先行 B 要 52 根、再位移 25 根：76 根不够，77 根够。
    expect(technicalRating(line(76, 1)).items.find((one) => one.key === 'ichimoku')).toMatchObject({
      verdict: null,
      need: 77,
    })
    expect(technicalRating(line(77, 1)).items.find((one) => one.key === 'ichimoku')!.verdict).toBe(1)
  })

  it('直线下跌是镜像：均线组 −14/15', () => {
    const result = technicalRating(line(300, -1, 1000))
    expect(result.ma).toMatchObject({ buy: 0, neutral: 1, sell: 14 })
    expect(result.ma.score).toBeCloseTo(-14 / 15, 12)
  })

  it('综合 = 两组平均；每项贡献加起来正好是综合分', () => {
    const result = technicalRating(line(300, 1))
    expect(result.all.score).toBeCloseTo((result.ma.score! + result.osc.score!) / 2, 12)
    const sum = result.items.reduce((total, one) => total + (one.contribution ?? 0), 0)
    expect(sum).toBeCloseTo(result.all.score!, 12)
    expect(result.all.total).toBe(26)
    expect(result.osc.total).toBe(11)
  })

  it('不足 200 根：SMA / EMA 200 写数据不够、不计入平均，参与项数跟着少', () => {
    const result = technicalRating(line(150, 1))
    for (const key of ['sma200', 'ema200'])
      expect(result.items.find((one) => one.key === key)).toMatchObject({
        verdict: null,
        value: null,
        contribution: null,
      })
    expect(result.ma).toMatchObject({ used: 13, total: 15, buy: 12 })
    expect(result.ma.score).toBeCloseTo(12 / 13, 12)
  })

  it('只有 20 根：长周期项全写数据不够；没有 K 线时分数是空的，不是 0', () => {
    const short = technicalRating(line(20, 1))
    expect(short.items.filter((one) => one.verdict === null).every((one) => one.need > 20)).toBe(true)
    expect(short.items.filter((one) => one.need > 20).every((one) => one.verdict === null)).toBe(true)
    const none = technicalRating([])
    expect(none.all).toMatchObject({ score: null, used: 0, total: 26 })
    expect(none.ma.score).toBeNull()
  })
})

describe('给分析组件的一行', () => {
  it('三组的分数与个数平铺成列，明细在 items', () => {
    const result = technicalRating(line(300, 1))
    const row = ratingRow(result)
    expect(row).toMatchObject({
      score: result.all.score,
      buy: result.all.buy,
      used: 25,
      total: 26,
      maScore: result.ma.score,
      maBuy: 14,
      maNeutral: 1,
      maSell: 0,
      oscTotal: 11,
      bars: 300,
    })
    expect(row.items).toHaveLength(26)
  })
})
