// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  classifyPhases,
  classifyRegime,
  ladderRates,
  phaseSegments,
  regimeState,
  type RegimeMetrics,
  type RegimeState,
} from './cn-regime'
import vectors from './cn-regime.vectors.json'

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
