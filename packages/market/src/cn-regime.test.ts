// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  classifyPhases,
  classifyRegime,
  EMOTION_REGIME,
  ladderRates,
  ladderStats,
  percentileRank,
  phaseEma,
  phaseSegments,
  regimeState,
  type PhaseInput,
  type RegimeMetrics,
  type RegimeState,
} from './cn-regime'
import vectors from './cn-regime.vectors.json'
import type { DatasetRow } from './wire/dataset'

const up = (symbol: string, streak: number): DatasetRow => ({ symbol, streak })
const prev = (symbol: string, prevStreak: number): DatasetRow => ({ symbol, prevStreak })

describe('梯队指标', () => {
  it('首板、二板以上、三板以上、五板以上宽度，高度，非空档数，完整度', () => {
    const limitUp = [up('a', 1), up('b', 1), up('c', 2), up('d', 3), up('e', 3), up('f', 5)]
    const stats = ladderStats({ limitUp, prevLimitUp: [] })
    expect(stats).toMatchObject({ height: 5, firstBoard: 2, ge2: 4, ge3: 3, ge5: 1, rungs: 3 })
    // 2 到 5 板四档里 2、3、5 三档非空：3 ÷ 4。
    expect(stats.completeness).toBe(0.75)
    // 昨日涨停池是空的：池 0 家，晋级率没有。
    expect(stats).toMatchObject({ promoPool: 0, promoOk: 0, promoRate: null })
  })

  it('高度不到 3 板，梯队完整度是 null（TSP 文档写 null，代码给 0，我们按文档）', () => {
    expect(ladderStats({ limitUp: [up('a', 1), up('b', 2)], prevLimitUp: [] }).completeness).toBeNull()
  })

  it('晋级率：昨日涨停池里今天连板数 +1 的占比；池不足 10 家是 null，够了才给', () => {
    const pool = Array.from({ length: 10 }, (_, index) => prev(`s${index}`, 1))
    const sealed = [up('s0', 2), up('s1', 2), up('s2', 2), up('x', 1)]
    const stats = ladderStats({ limitUp: sealed, prevLimitUp: pool })
    expect(stats).toMatchObject({ promoPool: 10, promoOk: 3, promoRate: 0.3 })
    const small = ladderStats({ limitUp: sealed, prevLimitUp: pool.slice(0, 9) })
    expect(small).toMatchObject({ promoPool: 9, promoRate: null })
  })
})

describe('连板数缺失不当 0（#2430 审查）', () => {
  const pool = Array.from({ length: 10 }, (_, index) => prev(`s${index}`, 1))
  const unknown = (symbol: string): DatasetRow => ({ symbol, streak: null })

  it('同一批十只昨天首板、今天仍在涨停池、连板数全缺：高度、家数、晋级都是未知', () => {
    const stats = ladderStats({ limitUp: pool.map((row) => unknown(row.symbol as string)), prevLimitUp: pool })
    expect(stats).toMatchObject({
      height: null,
      firstBoard: null,
      ge2: null,
      ge3: null,
      ge5: null,
      rungs: null,
      completeness: null,
      promoPool: 10,
      promoOk: null,
      promoRate: null,
    })
  })

  it('昨天的连板数缺失：晋级池判不了；缺数的票不在昨日池里时晋级照算', () => {
    const lost = ladderStats({ limitUp: [up('s0', 2)], prevLimitUp: [{ symbol: 's0', prevStreak: null }] })
    expect(lost).toMatchObject({ height: 2, promoPool: null, promoOk: null, promoRate: null })
    const other = ladderStats({ limitUp: [up('s0', 2), unknown('x')], prevLimitUp: pool })
    expect(other).toMatchObject({ height: null, promoPool: 10, promoOk: 1, promoRate: 0.1 })
  })
})

describe('EMA', () => {
  it('第一个值起步，缺值沿用上一个平滑值，开头缺的用第一个有值的回填，全缺是 0', () => {
    expect(phaseEma([3, 6, null, 9], 0.5)).toEqual([3, 4.5, 4.5, 6.75])
    expect(phaseEma([null, null, 4], 0.5)).toEqual([4, 4, 4])
    expect(phaseEma([null, null], 0.5)).toEqual([0, 0])
  })
})

const day = (over: Partial<PhaseInput>): PhaseInput => ({
  maxStreak: 3,
  firstBoard: 40,
  ge2: 10,
  promoRate: 0.2,
  sealRate: 0.7,
  state: null,
  ...over,
})
const repeat = (count: number, input: PhaseInput) => Array.from({ length: count }, () => input)

describe('阶段', () => {
  it('高度、二板以上宽度、首板都贴地：冰点', () => {
    expect(new Set(classifyPhases(repeat(6, day({ maxStreak: 2, ge2: 3, firstBoard: 10, promoRate: 0.1 }))))).toEqual(
      new Set(['ice']),
    )
  })

  it('高度 8、二板以上 20、晋级率 0.3：主升', () => {
    expect(classifyPhases(repeat(4, day({ maxStreak: 8, ge2: 20, promoRate: 0.3 })))[3]).toBe('rally')
  })

  it('二板以上 60：高潮（优先于主升）', () => {
    expect(classifyPhases(repeat(3, day({ maxStreak: 9, ge2: 60, promoRate: 0.4 })))[2]).toBe('climax')
  })

  it('自高位回落、晋级率塌到 0.1：退潮；两日确认才切，单日翻转不算', () => {
    // 前 6 天是主升，之后晋级率崩、二板以上宽度回落。
    const strong = repeat(6, day({ maxStreak: 8, ge2: 25, promoRate: 0.3 }))
    const labels = classifyPhases([...strong, day({ maxStreak: 4, ge2: 5, promoRate: 0.02, sealRate: 0.4 })])
    // 只出现一天的新标签还不切换：第 7 天仍是主升。
    expect(labels.slice(0, 6)).toEqual(Array(6).fill('rally'))
    expect(labels[6]).toBe('rally')
  })

  it('弱档否决：情绪档位是偏弱 / 弱势时，正向阶段降为修复；没存档位（null）不否决', () => {
    const rally = day({ maxStreak: 8, ge2: 20, promoRate: 0.3 })
    expect(classifyPhases(repeat(3, { ...rally, state: EMOTION_REGIME.frozen }))).toEqual([
      'repair',
      'repair',
      'repair',
    ])
    expect(classifyPhases(repeat(3, { ...rally, state: EMOTION_REGIME.cold }))[2]).toBe('repair')
    expect(classifyPhases(repeat(3, { ...rally, state: EMOTION_REGIME.warm }))[2]).toBe('rally')
    expect(classifyPhases(repeat(3, rally))[2]).toBe('rally')
  })

  it('什么都不符合：修复（兜底）', () => {
    expect(classifyPhases(repeat(3, day({ maxStreak: 6, ge2: 10, firstBoard: 60, promoRate: 0.2 })))[2]).toBe('repair')
  })
})

describe('历史分位', () => {
  it('不高于这一天的占比（含它自己），没值的日子与不足两个有数的日子是 null', () => {
    const values = [1, 2, 3, null, 4]
    expect(percentileRank(values, 0)).toBe(25)
    expect(percentileRank(values, 2)).toBe(75)
    expect(percentileRank(values, 4)).toBe(100)
    expect(percentileRank(values, 3)).toBeNull()
    expect(percentileRank([5, null], 0)).toBeNull()
  })
})

// 金样例（cn-regime.vectors.json）由 tick-stock-panel 提交 3f6e9a6 的原 Python 代码生成（2026-12-04）：
// regime_builder.classify_state / _compute_subscores 跑 60 组随机读数（含缺数、封板率为 0、极值），
// market_phase.classify_phase_series 跑两段随机游走的梯队（200 天、150 天，六个阶段都出现）。生成脚本没有提交：它要导入 TSP 的源码。

const STATE: Readonly<Record<string, RegimeState>> = {
  strong: 'strong',
  lean_strong: 'leanStrong',
  range: 'range',
  lean_weak: 'leanWeak',
  weak: 'weak',
}

type PyMetrics = (typeof vectors.scores)[number]['in']

/** TSP 的读数（涨幅是小数，占比是百分数）→ 我们的（涨幅也是百分数）。 */
const metricsOf = (m: PyMetrics): RegimeMetrics => ({
  upShare: m.up_pct,
  avgChange: m.avg_pct * 100,
  medianChange: m.median_pct * 100,
  strongUpShare: m.strong_up_pct,
  strongDownShare: m.strong_down_pct,
  limitUp: m.limit_up,
  sealRate: m.seal_rate,
  maxStreak: m.max_consecutive,
  indexChange: m.index_pct * 100,
  aboveMa20: m.above_ma20_pct,
})

describe('市场环境综合分（照搬 tick-stock-panel，逐位一致）', () => {
  it('60 组读数的综合分、档位与 4 个子分都和原 Python 实现相同', () => {
    for (const [index, item] of vectors.scores.entries()) {
      const result = classifyRegime(metricsOf(item.in))
      expect(result, `第 ${index} 组`).toEqual({
        score: item.score,
        state: STATE[item.state],
        profit: item.profit,
        speculation: item.speculation,
        resilience: item.resilience,
        trend: item.trend,
      })
    }
  })

  it('档位边界：70 强势、55 偏强、45 震荡、30 偏弱，再低是弱势', () => {
    expect([70, 69, 55, 54, 45, 44, 30, 29].map(regimeState)).toEqual([
      'strong',
      'leanStrong',
      'leanStrong',
      'range',
      'range',
      'leanWeak',
      'leanWeak',
      'weak',
    ])
  })
})

describe('情绪周期阶段（照搬 tick-stock-panel，逐位一致）', () => {
  it('两段随机游走的逐日阶段和原 Python 实现相同（EMA 平滑、2 日确认、弱档否决都在里面）', () => {
    for (const series of vectors.phases) {
      const phases = classifyPhases(
        series.rows.map((row) => ({
          maxStreak: row.max_consecutive,
          firstBoard: row.first_board,
          ge2: row.ge2_count,
          promoRate: row.promo_rate,
          sealRate: row.seal_rate,
          state: STATE[row.state],
        })),
      )
      expect(phases).toEqual(series.phases)
    }
  })

  it('噪声里不出现只有 1 天的翻转（切换要连续 2 天）', () => {
    for (const series of vectors.phases) {
      const segments = phaseSegments(
        series.rows.map((row) => row.date),
        series.phases as never,
      )
      // 最后一段可能还在进行；第一段从第一天起算。中间的段都至少 2 天。
      for (const segment of segments.slice(1, -1)) expect(segment.days).toBeGreaterThanOrEqual(2)
    }
  })

  it('晋级率：昨日连板池不足 10 家记 null；梯队完整度：最高板 < 3 是 0', () => {
    const base = { maxStreak: 5, firstBoard: 30, ge2: 9, ge3: 4, ge5: 1, rungsFilled: 3, promoPool: 9, promoOk: 3 }
    expect(ladderRates(base)).toEqual({ promoRate: null, completeness: 0.75 })
    expect(ladderRates({ ...base, promoPool: 20, promoOk: 5 }).promoRate).toBe(0.25)
    expect(ladderRates({ ...base, maxStreak: 2 }).completeness).toBe(0)
  })
})
