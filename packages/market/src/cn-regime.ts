// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// 市场环境（5 档综合分）与情绪周期（6 阶段）：照搬 tick-stock-panel（shy3130/tick-stock-panel，提交 3f6e9a6，2026-12-04 读）改写成 TS。
// 综合分：backend/app/services/regime_builder.py 的 WEIGHTS、STATE_*、_compute_subscores、classify_state、_aggregate_daily（第 30–330 行）；
// 阶段：backend/app/services/market_phase.py 的阈值常量、finalize_ladder_row、_ema、classify_phase_series（全文），口径说明在它的 docs/market-phase.md。
// 原许可证：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 所有区间、权重、档位与阶段阈值都是 TSP 的出厂口径。依据：它写明由 A 股 2022–2026（综合分）与 2020-08–2026-08 共 1454 个交易日（阶段）的
// 真实分位数标定（标定脚本没有提交，我们没有复核），这里原样保留，不当成我们的结论。和原实现逐位一致：取整照 Python 的 round（逢 .5 取偶）；
// 原实现把「封板率是 0 或缺数」「站上 20 日线比例是 0 或缺数」都当 0.5（Python 的 `x or 0.5`），这里照做。
// 改动：档位与阶段用英文键，界面自己翻；不依赖 polars，输入是每天聚合好的读数（谁来聚合见服务的 day-bars-calc.ts 与模拟源）。
//
// 两张表用同一份阶段规则：cn.regimeHistory（全市场日线回算，约 250 天）与每日复盘的 cn.regime（#2423，涨停四池存档，约 30 天）。
// 后者跟 TSP 不同的几处：
// - 梯队完整度：market-phase.md 写「height < 3 时为 null」，market_phase.py 的 finalize_ladder_row 却给 0.0；ladderStats 按文档写的给 null
//   （0.0 会被误读成「一档都没接上」），ladderRates 照代码给 0。
// - 只有存过涨停四池的交易日进序列（不拿别的日子顶、不插值），EMA 与「5 日前」都在这些日子里算；起点几天历史不够，阶段不可靠，界面上写明。
// - 弱档否决用当天存下的情绪档位（cn-pools-derived.ts 的五档），对应关系见 EMOTION_REGIME；当天没存过时不否决，同 TSP「state 列缺失时不启用」。
// - 封板率：cn.sentiment 是百分数，进来先除 100。

import { pyRound, scoreOf, type EmotionLevel } from './emotion-score'
import type { DatasetCell, DatasetRow } from './wire/dataset'

/** 5 档：强势、偏强、震荡、偏弱、弱势。 */
export const REGIME_STATES = ['strong', 'leanStrong', 'range', 'leanWeak', 'weak'] as const
export type RegimeState = (typeof REGIME_STATES)[number]

/** 6 阶段：冰点、启动、主升、高潮、退潮、修复（兜底）。 */
export const REGIME_PHASES = ['ice', 'ignite', 'rally', 'climax', 'ebb', 'repair'] as const
export type RegimePhase = (typeof REGIME_PHASES)[number]

/** 4 个子维度的权重（regime_builder.py WEIGHTS）。 */
export const REGIME_WEIGHTS = { profit: 0.35, speculation: 0.25, resilience: 0.2, trend: 0.2 } as const

/** 档位下限：≥70 强势，55–70 偏强，45–55 震荡，30–45 偏弱，<30 弱势（STATE_*）。 */
export const REGIME_STATE_FLOORS = { strong: 70, leanStrong: 55, range: 45, leanWeak: 30 } as const

/**
 * 一个交易日的环境读数（_aggregate_daily 的 metrics）。占比都是 0 到 100 的百分数；涨幅是百分数（1.2 表示 1.2%）；
 * 封板率、站上 20 日线比例是 0 到 1 的小数。算不了的写 null。
 */
export type RegimeMetrics = {
  /** 上涨家数 ÷ 全部，%。 */
  upShare: number | null
  /** 平均涨幅，%。 */
  avgChange: number | null
  /** 中位涨幅，%。 */
  medianChange: number | null
  /** 涨幅 ≥ 3% 的家数 ÷ 全部，%。 */
  strongUpShare: number | null
  /** 跌幅 ≥ 3% 的家数 ÷ 全部，%。 */
  strongDownShare: number | null
  limitUp: number
  /** 涨停 ÷（涨停 + 炸板），0 到 1；没有涨停也没有炸板是 null。 */
  sealRate: number | null
  /** 最高连板。 */
  maxStreak: number
  /** 指数（上证指数）涨幅，%。 */
  indexChange: number | null
  /** 收盘在 20 日均线上方的家数 ÷ 有均线的家数，0 到 1。 */
  aboveMa20: number | null
}

export type RegimeScores = { profit: number; speculation: number; resilience: number; trend: number; score: number }

/** 4 个子维度与综合分（_compute_subscores）：都是 0 到 100，没有取整。 */
export function regimeScores(m: RegimeMetrics): RegimeScores {
  // 缺数照原实现 metrics.get(键, 默认值) 的默认值代入（上涨占比 50、涨幅与占比 0），不走 scoreOf 的中性 50：两者算出的分不完全相等。
  const up = m.upShare ?? 50
  const profit =
    scoreOf(up, 21, 75) * 0.45 +
    scoreOf(m.avgChange ?? 0, -1.2, 1.3) * 0.25 +
    scoreOf(m.medianChange ?? 0, -1.2, 1.3) * 0.2 +
    scoreOf((m.strongUpShare ?? 0) - (m.strongDownShare ?? 0), -13, 14) * 0.1
  const speculation =
    scoreOf(m.limitUp, 35, 97) * 0.3 +
    scoreOf((m.sealRate || 0.5) * 100, 57, 75) * 0.4 +
    scoreOf(m.maxStreak, 4, 9) * 0.3
  const resilience = 100 - scoreOf(m.strongDownShare ?? 0, 2, 18)
  const trend = scoreOf(m.indexChange ?? 0, -2.5, 2.5) * 0.5 + scoreOf((m.aboveMa20 || 0.5) * 100, 22, 76) * 0.5
  const score =
    profit * REGIME_WEIGHTS.profit +
    speculation * REGIME_WEIGHTS.speculation +
    resilience * REGIME_WEIGHTS.resilience +
    trend * REGIME_WEIGHTS.trend
  return { profit, speculation, resilience, trend, score: Math.max(0, Math.min(100, score)) }
}

/** 综合分（取整后的 0 到 100）→ 档位（classify_state）。 */
export function regimeState(score: number): RegimeState {
  if (score >= REGIME_STATE_FLOORS.strong) return 'strong'
  if (score >= REGIME_STATE_FLOORS.leanStrong) return 'leanStrong'
  if (score >= REGIME_STATE_FLOORS.range) return 'range'
  if (score >= REGIME_STATE_FLOORS.leanWeak) return 'leanWeak'
  return 'weak'
}

/** 一天的综合分（取整）、档位与 4 个子分（取整），同 regime_history 存的那几列。 */
export function classifyRegime(m: RegimeMetrics): {
  score: number
  state: RegimeState
  profit: number
  speculation: number
  resilience: number
  trend: number
} {
  const sub = regimeScores(m)
  const score = Math.max(0, Math.min(100, pyRound(sub.score)))
  return {
    score,
    state: regimeState(score),
    profit: pyRound(sub.profit),
    speculation: pyRound(sub.speculation),
    resilience: pyRound(sub.resilience),
    trend: pyRound(sub.trend),
  }
}

// ───────────── 情绪周期阶段（market_phase.py） ─────────────

/** 阶段阈值（market_phase.py 顶部常量；注释是它写的分位数）。 */
export const PHASE_THRESHOLDS = {
  climaxGe2: 50, // p90(25) 的 2 倍
  climaxFirstBoard: 220, // p90(88) 的 2.5 倍
  rallyHeight: 7, // p60
  rallyGe2: 15, // p60
  rallyPromo: 0.23, // p60
  rallyPromoAlt: 0.3, // p85+
  rallyGe2Alt: 12,
  rallyHeightAlt: 5,
  ebbPromo: 0.15, // p20
  ebbPromoStrict: 0.13,
  ebbSeal: 0.57, // ~p10–p15
  ebbRecentGe2: 12, // 5 日前 2 板以上家数高于这个才算「自高位退潮」
  ebbRecentHeight: 6,
  igniteGe2Delta: 3, // 2 板以上家数较 5 日前增加
  igniteGe2: 8, // p20–p40
  ignitePromo: 0.2, // ~p55
  igniteHeightDelta: 1, // 高度较 5 日前抬升
  igniteHeight: 5, // p40
  ignitePromoSoft: 0.19,
  iceHeight: 4, // p10–p20
  iceGe2: 6, // p10
  iceFirstBoard: 24, // p10
} as const

/** 昨日连板池少于这么多家时晋级率记 null（小样本噪声），不填 0。 */
export const PROMO_MIN_POOL = 10
/** 驱动量的 EMA 系数（约 5 日）。 */
const EMA_ALPHA = 1 / 3
/** 切换要连续几天出现新标签。 */
export const PHASE_CONFIRM_DAYS = 2
/** 回看几天比「较 5 日前」。 */
const LOOKBACK = 5

/** 一天的连板梯队（finalize_ladder_row 的输入）。 */
export type LadderCounts = {
  /** 最高连板。 */
  maxStreak: number
  /** 首板（1 连板）家数。 */
  firstBoard: number
  /** 2 板及以上、3 板及以上、5 板及以上家数。 */
  ge2: number
  ge3: number
  ge5: number
  /** 2 到最高板之间有票的档数。 */
  rungsFilled: number
  /** 昨天连板（≥1）的家数、其中今天连板数正好加一的家数。 */
  promoPool: number
  promoOk: number
}

/** 晋级率（0 到 1，池子不足 10 家是 null）与梯队完整度（2 到最高板中有票的档的占比，最高板 < 3 是 0）。 */
export function ladderRates(ladder: LadderCounts): { promoRate: number | null; completeness: number } {
  const completeness = ladder.maxStreak >= 3 ? ladder.rungsFilled / (ladder.maxStreak - 1) : 0
  const promoRate = ladder.promoPool >= PROMO_MIN_POOL ? ladder.promoOk / ladder.promoPool : null
  return { promoRate, completeness }
}

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null

/** 由涨停四池算的一天梯队（TSP 的 ladder_daily_aggs、finalize_ladder_row）。涨停池里有一只缺连板数（上游给「-」），高度与各档家数就是 null，不当 0。 */
export type LadderStats = {
  /** 最高连板数（高度）。 */
  height: number | null
  firstBoard: number | null
  ge2: number | null
  ge3: number | null
  ge5: number | null
  /** 2 板以上有几档非空（rungs_filled）。 */
  rungs: number | null
  /** 梯队完整度：2 到 height 档里非空档的占比，0 到 1；高度不到 3 板是 null。 */
  completeness: number | null
  /** 昨日涨停池里有几只、其中今天继续封（连板数 +1）的几只；晋级率 = ok ÷ pool，池不足 PROMO_MIN_POOL 是 null。 */
  /** 昨日涨停池里有一只缺连板数时池判不了（null）；池里有一只今天仍在涨停池却缺连板数时，晋级几家判不了。 */
  promoPool: number | null
  promoOk: number | null
  promoRate: number | null
}

export function ladderStats(pools: {
  limitUp: readonly DatasetRow[]
  prevLimitUp: readonly DatasetRow[]
}): LadderStats {
  const cells = pools.limitUp.map((row) => numberOf(row.streak))
  const streaks = cells.every((streak) => streak !== null) ? (cells as number[]) : null
  const count = (keep: (streak: number) => boolean) => streaks?.filter(keep).length ?? null
  const height = streaks === null ? null : Math.max(0, ...streaks)
  const rungs = streaks === null ? null : new Set(streaks.filter((streak) => streak >= 2)).size
  const sealed = new Map(pools.limitUp.map((row) => [row.symbol, numberOf(row.streak)]))
  const known = pools.prevLimitUp.every((row) => numberOf(row.prevStreak) !== null)
  const pool = known ? pools.prevLimitUp.filter((row) => numberOf(row.prevStreak)! >= 1) : null
  // 昨日池里的票今天不在涨停池就是没晋级；在池里但缺连板数则判不了。
  const ok =
    pool === null || pool.some((row) => sealed.get(row.symbol) === null)
      ? null
      : pool.filter((row) => sealed.get(row.symbol) === numberOf(row.prevStreak)! + 1).length
  return {
    height,
    firstBoard: count((streak) => streak === 1),
    ge2: count((streak) => streak >= 2),
    ge3: count((streak) => streak >= 3),
    ge5: count((streak) => streak >= 5),
    rungs,
    completeness:
      height !== null && rungs !== null && height >= 3 ? Math.round((rungs / (height - 1)) * 10_000) / 10_000 : null,
    promoPool: pool?.length ?? null,
    promoOk: ok,
    promoRate:
      pool !== null && ok !== null && pool.length >= PROMO_MIN_POOL
        ? Math.round((ok / pool.length) * 10_000) / 10_000
        : null,
  }
}

/** 阶段判定的一天：驱动量与那天的档位（弱档否决用）。 */
export type PhaseInput = {
  maxStreak: number | null
  firstBoard: number | null
  ge2: number | null
  /** 0 到 1。 */
  promoRate: number | null
  /** 0 到 1。 */
  sealRate: number | null
  state?: RegimeState | null
}

/** 情绪总分的五档（每日复盘存的那份）→ 环境档位，弱档否决用。 */
export const EMOTION_REGIME: Readonly<Record<EmotionLevel, RegimeState>> = {
  strong: 'strong',
  warm: 'leanStrong',
  neutral: 'range',
  cold: 'leanWeak',
  frozen: 'weak',
}

/** 缺值沿用上一个平滑值；最前面的缺值用第一个有值的平滑值；全缺是 0（_ema）。 */
export function phaseEma(values: readonly (number | null)[], alpha = EMA_ALPHA): number[] {
  const out: (number | null)[] = []
  let current: number | null = null
  for (const value of values) {
    if (value === null || Number.isNaN(value)) {
      out.push(current)
      continue
    }
    current = current === null ? value : current + alpha * (value - current)
    out.push(current)
  }
  const first = out.findIndex((value) => value !== null)
  if (first < 0) return values.map(() => 0)
  for (let i = 0; i < first; i++) out[i] = out[first]
  return out as number[]
}

const POSITIVE: ReadonlySet<RegimePhase> = new Set(['climax', 'rally', 'ignite'])
const VETO: ReadonlySet<RegimeState> = new Set(['weak', 'leanWeak'])

/**
 * 给一段从早到晚的交易日打阶段（classify_phase_series）：各驱动量先 EMA 平滑，逐日按优先级判
 * （高潮 > 主升 > 冰点 > 退潮 > 启动 > 修复兜底，冰点排在退潮前），档位是偏弱、弱势时正向阶段一律降为修复，
 * 再要求新标签连续 2 天出现才切换。阶段依赖整段序列，所以要传从最早能算的那天起的全部日子，不能只传最后几天。
 */
export function classifyPhases(days: readonly PhaseInput[], t = PHASE_THRESHOLDS): RegimePhase[] {
  const height = phaseEma(days.map((day) => day.maxStreak))
  const first = phaseEma(days.map((day) => day.firstBoard))
  const ge2 = phaseEma(days.map((day) => day.ge2))
  const promo = phaseEma(days.map((day) => day.promoRate))
  const seal = phaseEma(days.map((day) => day.sealRate))
  const raw = (i: number): RegimePhase => {
    const h = height[i]!
    const fb = first[i]!
    const g2 = ge2[i]!
    const pr = promo[i]!
    const sr = seal[i]!
    const g2Prev = ge2[Math.max(0, i - LOOKBACK)]!
    const hPrev = height[Math.max(0, i - LOOKBACK)]!
    if (g2 >= t.climaxGe2 || fb >= t.climaxFirstBoard) return 'climax'
    if (h >= t.rallyHeight && g2 >= t.rallyGe2 && pr >= t.rallyPromo) return 'rally'
    if (pr >= t.rallyPromoAlt && g2 >= t.rallyGe2Alt && h >= t.rallyHeightAlt) return 'rally'
    if (h <= t.iceHeight && g2 <= t.iceGe2 && fb <= t.iceFirstBoard) return 'ice'
    const fromHigh = g2Prev >= t.ebbRecentGe2 || hPrev >= t.ebbRecentHeight
    if (fromHigh && pr <= t.ebbPromo && g2 < g2Prev) return 'ebb'
    if (pr <= t.ebbPromoStrict && sr <= t.ebbSeal) return 'ebb'
    if (g2 - g2Prev >= t.igniteGe2Delta && g2 >= t.igniteGe2 && pr >= t.ignitePromo) return 'ignite'
    if (h - hPrev >= t.igniteHeightDelta && h >= t.igniteHeight && pr >= t.ignitePromoSoft) return 'ignite'
    return 'repair'
  }
  const labels: RegimePhase[] = []
  let current: RegimePhase | null = null
  let pending: RegimePhase | null = null
  let run = 0
  for (let i = 0; i < days.length; i++) {
    let label = raw(i)
    const state = days[i]!.state
    if (state && POSITIVE.has(label) && VETO.has(state)) label = 'repair'
    if (current === null) {
      current = label
    } else if (label === current) {
      pending = null
      run = 0
    } else {
      if (label === pending) run++
      else {
        pending = label
        run = 1
      }
      if (run >= PHASE_CONFIRM_DAYS) {
        current = label
        pending = null
        run = 0
      }
    }
    labels.push(current)
  }
  return labels
}

/** 一段连续的同一阶段：从哪天到哪天、几天。 */
export type PhaseSegment = { phase: RegimePhase; from: string; to: string; days: number }

/** 把逐日的阶段并成连续的段（从早到晚）。 */
export function phaseSegments(dates: readonly string[], phases: readonly RegimePhase[]): PhaseSegment[] {
  const segments: PhaseSegment[] = []
  for (let i = 0; i < dates.length; i++) {
    const last = segments.at(-1)
    if (last && last.phase === phases[i]) {
      last.to = dates[i]!
      last.days++
    } else segments.push({ phase: phases[i]!, from: dates[i]!, to: dates[i]!, days: 1 })
  }
  return segments
}

/**
 * 历史分位（0 到 100）：这一天的值在序列里所有有数的日子（含这一天）中，不高于它的占比。我们自己的口径（TSP 的页面怎么算没公开，待核对）；
 * 少于 2 个有数的日子或这一天没有值是 null。
 */
export function percentileRank(values: readonly (number | null)[], index: number): number | null {
  const value = values[index]
  if (value === null || value === undefined) return null
  const known = values.filter((item): item is number => item !== null)
  if (known.length < 2) return null
  return Math.round((known.filter((item) => item <= value).length / known.length) * 10_000) / 100
}
