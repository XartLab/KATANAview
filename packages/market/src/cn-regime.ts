// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// 梯队指标、情绪周期阶段（冰点 / 启动 / 主升 / 高潮 / 退潮 / 修复）与历史分位（#2423，标准定义在 wire/cn/regime.ts）。纯函数。
// 阶段规则、阈值、EMA 平滑与两日确认照搬 tick-stock-panel（shy3130/tick-stock-panel，docs/market-phase.md 与
// backend/app/services/market_phase.py，commit 2b1dfee，2026-11-27 读）改写成 TS。原许可证：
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
// 阈值是 TSP 标定自它自己 2020-08 到 2026-08 全市场 1454 个交易日的 p10 / p60 / p90 分位数（market-phase.md），原样保留、集中在 TSP_PHASE_CONFIG，
// 不当成我们的结论；我们没有那么长的历史重新标定。和 TSP 的差别（都是我们改的，依据在后面）：
// - 梯队完整度：market-phase.md 写「height < 3 时为 null」，market_phase.py 的 finalize_ladder_row 却给 0.0；这里按文档写的给 null（0.0 会被误读成「一档都没接上」）。
// - 数据是本机存档里有的那些交易日（涨停四池上游只留约 30 天，更早的只有服务一直开着存下的）。TSP 对全历史重标，这里 EMA 与「5 日前」都只在这些日子里算；
//   缺涨停四池存档的日子不进序列（不拿别的日子顶、不插值），所以「5 日前」是序列里往前数 5 个有数据的日子。起点的几天还没有足够的历史，
//   EMA 的初值就是第一天的值（TSP 同），阶段在起点附近不可靠，界面上写明。
// - 弱档否决：TSP 用它自己 5 档 state 的 weak / lean_weak；我们的情绪档位是同一份评分的五档（strong / warm / neutral / cold / frozen，cn-pools-derived.ts），
//   对应偏弱（cold）与弱势（frozen）。当天没有存下情绪总分（存档开始以前）时不启用否决，同 TSP「state 列缺失时不启用」。
// - 封板率：TSP 是 0 到 1 的比，我们 cn.sentiment 是百分数，进来先除 100。

import type { DatasetCell, DatasetRow } from './wire/dataset'
import type { EmotionLevel } from './emotion-score'

export const CN_PHASES = ['ice', 'ignite', 'rally', 'climax', 'ebb', 'repair'] as const
export type CnPhase = (typeof CN_PHASES)[number]

/** TSP 的出厂阈值（market_phase.py 顶部常量），见文件头。 */
export const TSP_PHASE_CONFIG = {
  climaxGe2: 50,
  climaxFirstBoard: 220,
  rallyHeight: 7,
  rallyGe2: 15,
  rallyPromo: 0.23,
  rallyPromoAlt: 0.3,
  rallyGe2Alt: 12,
  rallyHeightAlt: 5,
  ebbPromo: 0.15,
  ebbPromoStrict: 0.13,
  ebbSeal: 0.57,
  ebbRecentGe2: 12,
  ebbRecentHeight: 6,
  igniteGe2Delta: 3,
  igniteGe2: 8,
  ignitePromo: 0.2,
  igniteHeightDelta: 1,
  igniteHeight: 5,
  ignitePromoSoft: 0.19,
  iceHeight: 4,
  iceGe2: 6,
  iceFirstBoard: 24,
  /** 晋级率的最小池（家）：少于它记 null（小样本噪声）。 */
  promoMinPool: 10,
  /** EMA 的 alpha（约 5 日）与阶段切换需要连续几日同标签。 */
  emaAlpha: 1 / 3,
  confirmDays: 2,
} as const
export type PhaseConfig = typeof TSP_PHASE_CONFIG

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null

/** 一天的梯队指标（TSP 的 ladder_daily_aggs、finalize_ladder_row）。涨停池里有一只缺连板数（上游给「-」），高度与各档家数就是 null，不当 0。 */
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
  /** 昨日涨停池里有几只、其中今天继续封（连板数 +1）的几只；晋级率 = ok ÷ pool，池不足 promoMinPool 是 null。 */
  /** 昨日涨停池里有一只缺连板数时池判不了（null）；池里有一只今天仍在涨停池却缺连板数时，晋级几家判不了。 */
  promoPool: number | null
  promoOk: number | null
  promoRate: number | null
}

export function ladderStats(
  pools: { limitUp: readonly DatasetRow[]; prevLimitUp: readonly DatasetRow[] },
  config: PhaseConfig = TSP_PHASE_CONFIG,
): LadderStats {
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
      pool !== null && ok !== null && pool.length >= config.promoMinPool
        ? Math.round((ok / pool.length) * 10_000) / 10_000
        : null,
  }
}

/** EMA（TSP 的 _ema）：缺值沿用上一个平滑值；开头缺的用第一个有值的回填；全缺是 0。 */
export function phaseEma(values: readonly (number | null)[], alpha: number): number[] {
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
  return out.map((value, index) => (index < first ? out[first]! : value!))
}

/** 阶段序列的一天的输入（TSP 的 classify_phase_series 的列）。seal 与 promo 是 0 到 1 的比，缺是 null。 */
export type PhaseInput = {
  height: number
  firstBoard: number
  ge2: number
  promo: number | null
  seal: number | null
  /** 当天的情绪档位（存过才有）：cold、frozen 时否决正向阶段。 */
  level: EmotionLevel | null
}

const POSITIVE: ReadonlySet<CnPhase> = new Set(['climax', 'rally', 'ignite'])
const VETO: ReadonlySet<EmotionLevel> = new Set(['cold', 'frozen'])

/** 一串交易日（从早到晚）的阶段：EMA 平滑 → 逐日按优先级判 → 两日确认才切换；弱档否决正向阶段。 */
export function classifyPhases(days: readonly PhaseInput[], config: PhaseConfig = TSP_PHASE_CONFIG): CnPhase[] {
  const smooth = (pick: (day: PhaseInput) => number | null) =>
    phaseEma(
      days.map((day) => pick(day)),
      config.emaAlpha,
    )
  const height = smooth((day) => day.height)
  const first = smooth((day) => day.firstBoard)
  const ge2 = smooth((day) => day.ge2)
  const promo = smooth((day) => day.promo)
  const seal = smooth((day) => day.seal)

  const rawLabel = (i: number): CnPhase => {
    const [h, fb, g2, pr, sr] = [height[i]!, first[i]!, ge2[i]!, promo[i]!, seal[i]!]
    const g2Prev = ge2[Math.max(0, i - 5)]!
    const hPrev = height[Math.max(0, i - 5)]!
    if (g2 >= config.climaxGe2 || fb >= config.climaxFirstBoard) return 'climax'
    if (h >= config.rallyHeight && g2 >= config.rallyGe2 && pr >= config.rallyPromo) return 'rally'
    if (pr >= config.rallyPromoAlt && g2 >= config.rallyGe2Alt && h >= config.rallyHeightAlt) return 'rally'
    // 冰点排在退潮前：长期死市不该被标成「自高位退潮」（TSP 的注释）。
    if (h <= config.iceHeight && g2 <= config.iceGe2 && fb <= config.iceFirstBoard) return 'ice'
    const fromHigh = g2Prev >= config.ebbRecentGe2 || hPrev >= config.ebbRecentHeight
    if (fromHigh && pr <= config.ebbPromo && g2 < g2Prev) return 'ebb'
    if (pr <= config.ebbPromoStrict && sr <= config.ebbSeal) return 'ebb'
    if (g2 - g2Prev >= config.igniteGe2Delta && g2 >= config.igniteGe2 && pr >= config.ignitePromo) return 'ignite'
    if (h - hPrev >= config.igniteHeightDelta && h >= config.igniteHeight && pr >= config.ignitePromoSoft)
      return 'ignite'
    return 'repair'
  }

  const labels: CnPhase[] = []
  let current: CnPhase | null = null
  let pending: CnPhase | null = null
  let run = 0
  for (let i = 0; i < days.length; i++) {
    let raw = rawLabel(i)
    const level = days[i]!.level
    if (POSITIVE.has(raw) && level !== null && VETO.has(level)) raw = 'repair'
    if (current === null) {
      current = raw
    } else if (raw === current) {
      pending = null
      run = 0
    } else {
      run = raw === pending ? run + 1 : 1
      pending = raw
      if (run >= config.confirmDays) {
        current = raw
        pending = null
        run = 0
      }
    }
    labels.push(current)
  }
  return labels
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
