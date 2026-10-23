// SPDX-License-Identifier: AGPL-3.0-only
// 由涨停四池算连板梯队与市场情绪（#631，标准定义在 wire/cn/derived.ts）。纯函数，真实源（本机服务的 ashare）和模拟源跑同一份。
// 口径：
// - 封板率 = 涨停 ÷（涨停 + 炸板）× 100（#447 调研笔记第 4 节；TSP market_overview_builder.py 的 seal_rate 同式）。
// - 晋级：昨天 n 板（昨日涨停池的 prevStreak = n）里今天封到 n + 1 板的只数 ÷ 昨天 n 板的只数。3 板以上合成一档（昨天 ≥ 3 板的一起算）。
// - 「2 板及以上」与最高板照 TSP 的 tier2_count、max_boards。
// - 连板梯队的「没接上」：昨天 n − 1 板、今天没封到 n 板的票，在炸板池就是 broken、在跌停池就是 limitDown，否则 missed；涨跌幅取昨日涨停池里的今日表现。
// 情绪分照 TSP（emotion-score.ts）。这里只有四池，只能算「投机」一个维度；其余五个维度缺数时不给总分（emotionScore 为空），不拿中性 50 充数。

import type { DatasetCell, DatasetRow } from './wire/dataset'
import { emotionScore, dimensionValue, TSP_EMOTION_CONFIG, type EmotionConfig } from './emotion-score'

export type CnPools = {
  limitUp: readonly DatasetRow[]
  broken: readonly DatasetRow[]
  limitDown: readonly DatasetRow[]
  prevLimitUp: readonly DatasetRow[]
}

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const streakOf = (row: DatasetRow, key: 'streak' | 'prevStreak') => numberOf(row[key]) ?? 0

const percent = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)

/** 昨天 tier 板（3 是「3 板及以上」）的票：昨日涨停池里 prevStreak 落在这一档的。 */
const candidatesOf = (pools: CnPools, tier: number, orMore = false) =>
  pools.prevLimitUp.filter((row) =>
    orMore ? streakOf(row, 'prevStreak') >= tier : streakOf(row, 'prevStreak') === tier,
  )

/** 这些昨天的票里，今天封到更高一档的只数。 */
function promoted(pools: CnPools, candidates: readonly DatasetRow[]): number {
  const sealed = new Map(pools.limitUp.map((row) => [row.symbol, streakOf(row, 'streak')]))
  return candidates.filter((row) => (sealed.get(row.symbol) ?? 0) > streakOf(row, 'prevStreak')).length
}

export type SentimentOptions = { config?: EmotionConfig }

/** 一个交易日的情绪读数（cn.sentiment 的一行）。 */
export function cnSentimentRow(date: string, pools: CnPools, options: SentimentOptions = {}): DatasetRow {
  const config = options.config ?? TSP_EMOTION_CONFIG
  const limitUp = pools.limitUp.length
  const broken = pools.broken.length
  const streaks = pools.limitUp.map((row) => streakOf(row, 'streak'))
  const maxStreak = streaks.length > 0 ? Math.max(...streaks) : 0
  const tier2Plus = streaks.filter((streak) => streak >= 2).length
  const sealRate = percent(limitUp, limitUp + broken)
  const rate = (candidates: readonly DatasetRow[]) => percent(promoted(pools, candidates), candidates.length)
  const prevChanges = pools.prevLimitUp.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  // 投机维度的四个子项（TSP 的指标名）；封板率缺数（没有涨停也没有炸板）时不放进去，按原实现跳过这个子项。
  const metrics = {
    limit_up: limitUp,
    max_boards: maxStreak,
    tier2_count: tier2Plus,
    ...(sealRate === null ? {} : { seal_rate: sealRate }),
  }
  const speculation = config.dimensions.speculation ? dimensionValue(config.dimensions.speculation, metrics) : null
  const overall = emotionScore(metrics, config)
  const complete = overall.missing.length === 0
  return {
    date,
    limitUp,
    limitDown: pools.limitDown.length,
    broken,
    sealRate,
    maxStreak,
    tier2Plus,
    promote1to2: rate(candidatesOf(pools, 1)),
    promote2to3: rate(candidatesOf(pools, 2)),
    promote3plus: rate(candidatesOf(pools, 3, true)),
    prevLimitUpChange:
      prevChanges.length > 0 ? prevChanges.reduce((sum, value) => sum + value, 0) / prevChanges.length : null,
    prevLimitUpRedRate: percent(prevChanges.filter((value) => value > 0).length, prevChanges.length),
    speculationScore: speculation?.available ? speculation.value : null,
    emotionScore: complete ? overall.score : null,
    emotionLabel: complete ? overall.level : null,
  }
}

/** 连板梯队（cn.ladder 的行）：按档从高到低，档内先封住的（按首封时间），再没接上的（按涨跌幅从高到低）。 */
export function cnLadderRows(pools: CnPools): DatasetRow[] {
  const sealedByTier = new Map<number, DatasetRow[]>()
  for (const row of pools.limitUp) {
    const tier = Math.max(1, streakOf(row, 'streak'))
    sealedByTier.set(tier, [...(sealedByTier.get(tier) ?? []), row])
  }
  const sealedSymbols = new Set(pools.limitUp.map((row) => row.symbol))
  const brokenSymbols = new Set(pools.broken.map((row) => row.symbol))
  const downSymbols = new Set(pools.limitDown.map((row) => row.symbol))
  const tiers = new Set([...sealedByTier.keys(), ...pools.prevLimitUp.map((row) => streakOf(row, 'prevStreak') + 1)])
  const rows: DatasetRow[] = []
  for (const tier of [...tiers].filter((value) => value >= 1).sort((a, b) => b - a)) {
    const sealed = [...(sealedByTier.get(tier) ?? [])].sort(
      (a, b) => (numberOf(a.firstSealedAt) ?? Infinity) - (numberOf(b.firstSealedAt) ?? Infinity),
    )
    const candidates = tier >= 2 ? candidatesOf(pools, tier - 1) : []
    const missed = candidates
      .filter((row) => !sealedSymbols.has(row.symbol))
      .sort((a, b) => (numberOf(b.changePercent) ?? -Infinity) - (numberOf(a.changePercent) ?? -Infinity))
    const summary = {
      tierCount: sealed.length,
      tierPromoted: tier >= 2 ? promoted(pools, candidates) : null,
      tierCandidates: tier >= 2 ? candidates.length : null,
    }
    for (const row of sealed)
      rows.push({
        symbol: row.symbol,
        name: row.name,
        tier,
        status: 'sealed',
        changePercent: row.changePercent ?? null,
        firstSealedAt: row.firstSealedAt ?? null,
        sealAmount: row.sealAmount ?? null,
        breaks: row.breaks ?? null,
        industry: row.industry ?? null,
        ...summary,
      })
    for (const row of missed)
      rows.push({
        symbol: row.symbol,
        name: row.name,
        tier,
        status: brokenSymbols.has(row.symbol) ? 'broken' : downSymbols.has(row.symbol) ? 'limitDown' : 'missed',
        changePercent: row.changePercent ?? null,
        firstSealedAt: null,
        sealAmount: null,
        breaks: null,
        industry: row.industry ?? null,
        ...summary,
      })
  }
  return rows
}
