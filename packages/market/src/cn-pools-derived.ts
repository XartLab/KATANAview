// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// cnMarketMetrics（全市场行情 → 情绪分的指标）照搬 tick-stock-panel（shy3130/tick-stock-panel，
// backend/app/services/market_overview_builder.py 的 build_overview，commit 487eab5，2026-11-11 读）改写成 TS。原许可证：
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
// 由涨停四池算连板梯队与市场情绪（#631，标准定义在 wire/cn/derived.ts）。纯函数，真实源（本机服务的 ashare）和模拟源跑同一份。
// 口径：
// - 封板率 = 涨停 ÷（涨停 + 炸板）× 100（#447 调研笔记第 4 节；TSP market_overview_builder.py 的 seal_rate 同式）。
// - 晋级：昨天 n 板（昨日涨停池的 prevStreak = n）里今天封到 n + 1 板的只数 ÷ 昨天 n 板的只数。3 板以上合成一档（昨天 ≥ 3 板的一起算）。
// - 「2 板及以上」与最高板照 TSP 的 tier2_count、max_boards。
// - 连板梯队的「没接上」：昨天 n − 1 板、今天没封到 n 板的票，在炸板池就是 broken、在跌停池就是 limitDown，否则 missed；涨跌幅取昨日涨停池里的今日表现。
// 情绪分照 TSP（emotion-score.ts）。四池只够算「投机」一个维度；其余五个维度（指数、赚钱、资金、抗跌、主线）要全市场快照、主要指数与
// 板块行情（cnMarketMetrics，照 TSP market_overview_builder.py 的 build_overview，2026-11-11 读 487eab5）。给了就算全六维与总分；
// 没给、或哪个维度缺数，就不给总分（emotionScore 为空），不拿中性 50 充数。

import type { DatasetCell, DatasetRow } from './wire/dataset'
import { isLabelBoard } from './cn-label-boards'
import { nextWindow, type LimitWindow } from './cn-limit-window'
import { emotionScore, TSP_EMOTION_CONFIG, type EmotionConfig, type Metrics } from './emotion-score'

export type CnPools = {
  limitUp: readonly DatasetRow[]
  broken: readonly DatasetRow[]
  limitDown: readonly DatasetRow[]
  prevLimitUp: readonly DatasetRow[]
}

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null
const streakOf = (row: DatasetRow, key: 'streak' | 'prevStreak') => numberOf(row[key])

/**
 * 补上游没给的连板数（东方财富的 lbc 偶尔是「-」）：不能当 0 板，那样晋级率和最高板都会偏低。两天的池子互相推得出：
 * 今天封住的，昨天也封了就是昨天的板数加一，昨天不在池里就是首板；昨天缺数、今天封到 n 板的，昨天是 n − 1 板。
 * 推不出来的留空，下面的统计一律不算它，只数由 unknownStreaks 报出去。
 */
function fillStreaks(pools: CnPools): CnPools {
  const before = new Map(pools.prevLimitUp.map((row) => [row.symbol, row]))
  const today = new Map(pools.limitUp.map((row) => [row.symbol, row]))
  return {
    ...pools,
    limitUp: pools.limitUp.map((row) => {
      if (streakOf(row, 'streak') !== null || pools.prevLimitUp.length === 0) return row
      const last = before.get(row.symbol)
      const prev = last ? streakOf(last, 'prevStreak') : 0
      return prev === null ? row : { ...row, streak: prev + 1 }
    }),
    prevLimitUp: pools.prevLimitUp.map((row) => {
      if (streakOf(row, 'prevStreak') !== null) return row
      const sealed = today.get(row.symbol)
      const streak = sealed ? streakOf(sealed, 'streak') : null
      return streak === null || streak < 2 ? row : { ...row, prevStreak: streak - 1 }
    }),
  }
}

/** 今天、昨天的涨停池里，连板数上游没给、也推不出来的只数。 */
export function unknownStreaks(pools: CnPools): number {
  const filled = fillStreaks(pools)
  const lost = (rows: readonly DatasetRow[], key: 'streak' | 'prevStreak') =>
    rows.filter((row) => streakOf(row, key) === null).map((row) => row.symbol)
  return new Set([...lost(filled.limitUp, 'streak'), ...lost(filled.prevLimitUp, 'prevStreak')]).size
}

const percent = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)

/** 昨天 tier 板（3 是「3 板及以上」）的票：昨日涨停池里 prevStreak 落在这一档的。 */
const candidatesOf = (pools: CnPools, tier: number, orMore = false) =>
  pools.prevLimitUp.filter((row) => {
    const streak = streakOf(row, 'prevStreak')
    return streak !== null && (orMore ? streak >= tier : streak === tier)
  })

/** 这些昨天的票里，今天封到更高一档的只数。 */
function promoted(pools: CnPools, candidates: readonly DatasetRow[]): number {
  const sealed = new Map(pools.limitUp.map((row) => [row.symbol, streakOf(row, 'streak')]))
  return candidates.filter((row) => (sealed.get(row.symbol) ?? 0) > (streakOf(row, 'prevStreak') ?? 0)).length
}

/** 情绪分另外五个维度要的行情：cn.snapshot、cn.indices、cn.boards 的概念与行业两张表（都是同一个交易日的）。 */
export type CnMarket = {
  snapshot: readonly DatasetRow[]
  indices: readonly DatasetRow[]
  concepts: readonly DatasetRow[]
  industries: readonly DatasetRow[]
}

/**
 * 「指数」维度平均哪几只：TSP 是上证指数、深证成指、创业板指、科创综指四只（index_const.py 的 CORE_INDEX_NAMES）。
 * cn.indices 没有科创综指（000680），这里用科创 50（000688）顶它的位置：口径差就在这一只。
 */
export const EMOTION_INDICES: readonly string[] = ['000001.XSHG', '399001.XSHE', '399006.XSHE', '000688.XSHG']

/** 强涨 / 强跌的线（TSP：change_pct >= 0.03 / <= -0.03，这里涨跌幅是百分数）与放量的线（vol_ratio_5d >= 1.5）。 */
const STRONG_MOVE = 3
const HIGH_VOLUME_RATIO = 1.5
/** 主线取概念、行业各自涨幅最高的几个（TSP：concept_rank / industry_rank 的 leading[:3]）。 */
const MAINLINE_TOP = 3
/**
 * 强势、弱势家数（#2423，TSP D04「强弱势家数」）：全市场里涨幅不低于 +3%、跌幅不低于 −3% 的只数，同 cnMarketMetrics 里算 strong_diff_pct 用的那条线
 * （TSP：change_pct >= 0.03 / <= -0.03）。没有快照是 null。停牌（没有成交量、涨跌幅 0）的票不算，同 cnMarketMetrics。
 */
export function strongCounts(snapshot: readonly DatasetRow[]): {
  strongUp: number
  strongDown: number
} | null {
  const rows = snapshot.filter((row) => (numberOf(row.volume) ?? 0) > 0 || (numberOf(row.changePercent) ?? 0) !== 0)
  if (rows.length === 0) return null
  const changes = rows.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  return {
    strongUp: changes.filter((value) => value >= STRONG_MOVE).length,
    strongDown: changes.filter((value) => value <= -STRONG_MOVE).length,
  }
}
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/**
 * 全市场行情 → 情绪分的指标（键名是 emotion-score.ts 的子项名）。照 TSP build_overview 的算法，差在数据口径，三处：
 * - 量比：TSP 用自己算的 5 日量比（vol_ratio_5d），这里是腾讯快照的量比。
 * - 主线：TSP 把概念 / 行业的成分股涨跌幅等权平均、成分数除以全市场只数；这里没有板块成分，用东方财富板块指数的涨跌幅
 *   和板块的涨跌家数之和（不含平盘）。
 * - 指数：见 EMOTION_INDICES。
 * 算不出的子项不放进结果（不给默认值）：emotionScore 据此判这个维度缺数。
 */
export function cnMarketMetrics(market: CnMarket): Metrics {
  // 真停牌（没有成交量、涨跌幅也是 0 或没有）不算（TSP 同）。
  const rows = market.snapshot.filter(
    (row) => (numberOf(row.volume) ?? 0) > 0 || (numberOf(row.changePercent) ?? 0) !== 0,
  )
  const total = rows.length
  const metrics: Record<string, number> = {}
  if (total > 0) {
    const changes = rows.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
    const strongUp = changes.filter((value) => value >= STRONG_MOVE).length
    const strongDown = changes.filter((value) => value <= -STRONG_MOVE).length
    metrics.up_pct = (changes.filter((value) => value > 0).length / total) * 100
    metrics.down_pct = (changes.filter((value) => value < 0).length / total) * 100
    if (changes.length > 0) {
      // TSP 的平均、中位涨跌是小数（0.01 = 1%），区间也按小数写；中位数取排序后第 n // 2 个（TSP 同，不取两数平均）。
      metrics.avg_pct = mean(changes) / 100
      metrics.median_pct = [...changes].sort((a, b) => a - b)[Math.floor(changes.length / 2)] / 100
    }
    metrics.strong_diff_pct = ((strongUp - strongDown) / total) * 100
    metrics.strong_down_pct = (strongDown / total) * 100
    const ratios = rows.map((row) => numberOf(row.volumeRatio)).filter((value) => value !== null)
    if (ratios.length > 0) {
      metrics.avg_vol_ratio = mean(ratios)
      metrics.high_vol_pct = (ratios.filter((value) => value >= HIGH_VOLUME_RATIO).length / total) * 100
    }
    const leading = [market.concepts, market.industries].flatMap((boards) =>
      boards
        .flatMap((row) => {
          const change = numberOf(row.changePercent)
          if (change === null || (typeof row.name === 'string' && isLabelBoard(row.name))) return []
          return [{ change, members: numberOf(row.members) ?? 0 }]
        })
        .sort((a, b) => b.change - a.change)
        .slice(0, MAINLINE_TOP),
    )
    if (leading.length > 0) {
      metrics.mainline_avg = Math.max(...leading.map((board) => board.change / 100))
      metrics.mainline_cover_pct = Math.max(...leading.map((board) => (board.members / total) * 100))
    }
  }
  const indexChanges = market.indices
    .filter((row) => typeof row.symbol === 'string' && EMOTION_INDICES.includes(row.symbol))
    .map((row) => numberOf(row.changePercent))
    .filter((value) => value !== null)
  if (indexChanges.length > 0) metrics.avg_index_pct = mean(indexChanges)
  return metrics
}

/** 没有情绪总分时，来源里（source.incomplete）写的是哪一种；界面按它写「取数中」还是「往日没有」。 */
export const MOOD_LACK = {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 服务写进来源里的原因，界面只拿它认是哪一种
  loading: '全市场行情还在取',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  past: '上游只有最近一个交易日的',
} as const

export type SentimentOptions = {
  config?: EmotionConfig
  /** 同一个交易日的全市场行情：给了才有另外五个维度和总分。 */
  market?: CnMarket
}

/** 一个交易日的情绪读数（cn.sentiment 的一行）。 */
export function cnSentimentRow(date: string, given: CnPools, options: SentimentOptions = {}): DatasetRow {
  const pools = fillStreaks(given)
  const config = options.config ?? TSP_EMOTION_CONFIG
  const limitUp = pools.limitUp.length
  const broken = pools.broken.length
  const streaks = pools.limitUp.map((row) => streakOf(row, 'streak')).filter((streak) => streak !== null)
  // 有涨停、却一只的连板数都没有：最高板不知道，不是 0。
  const unknown = limitUp > 0 && streaks.length === 0
  const maxStreak = unknown ? null : Math.max(0, ...streaks)
  const tier2Plus = unknown ? null : streaks.filter((streak) => streak >= 2).length
  const sealRate = percent(limitUp, limitUp + broken)
  const rate = (candidates: readonly DatasetRow[]) => percent(promoted(pools, candidates), candidates.length)
  const prevChanges = pools.prevLimitUp.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  // 投机维度的四个子项（TSP 的指标名）；封板率缺数（没有涨停也没有炸板）时不放进去，按原实现跳过这个子项。
  const metrics = {
    ...(options.market ? cnMarketMetrics(options.market) : {}),
    limit_up: limitUp,
    ...(maxStreak === null ? {} : { max_boards: maxStreak }),
    ...(tier2Plus === null ? {} : { tier2_count: tier2Plus }),
    ...(sealRate === null ? {} : { seal_rate: sealRate }),
  }
  const overall = emotionScore(metrics, config)
  const strong = options.market ? strongCounts(options.market.snapshot) : null
  const complete = overall.missing.length === 0
  /** 一个维度的分；缺数（或口径里没有这个维度）是 null。 */
  const scoreOfDimension = (key: string) => {
    const dimension = overall.dimensions.find((item) => item.key === key)
    return dimension?.available ? dimension.value : null
  }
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
    indexScore: scoreOfDimension('index'),
    profitScore: scoreOfDimension('profit'),
    moneyScore: scoreOfDimension('money'),
    speculationScore: scoreOfDimension('speculation'),
    resilienceScore: scoreOfDimension('resilience'),
    mainlineScore: scoreOfDimension('mainline'),
    emotionScore: complete ? overall.score : null,
    emotionLabel: complete ? overall.level : null,
    strongUp: strong?.strongUp ?? null,
    strongDown: strong?.strongDown ?? null,
  }
}

/** 连板梯队（cn.ladder 的行）：按档从高到低，档内先封住的（按首封时间），再没接上的（按涨跌幅从高到低）。 */
/**
 * 梯队每只票另带的两样（#2463，照复盘吧连板天梯的卡片：题材与分时小图，2026-11-29 读）：题材（涨停原因表的 reasons）与当天的分时走势（一列涨跌幅，从早到晚）。
 * 都按代码给；哪样没有（来源没接、这只票不在表里），那一列是 null，不拿别的顶。spark 列写成数字数组的 JSON 文字（数据集的格子只放标量）。
 */
export type LadderExtras = {
  themes?: ReadonlyMap<string, string>
  /** 涨停原因全文（寻龙看盘的池子明细最后一列）。 */
  reasons?: ReadonlyMap<string, string>
  sparks?: ReadonlyMap<string, readonly number[]>
}

/** spark 列的文字 → 一列数；不是数字数组的回空数组（表格的一格画不出来不该让整张表倒）。 */
export function parseSpark(value: unknown): number[] {
  if (typeof value !== 'string' || value === '') return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'number' && Number.isFinite(item))
      ? parsed
      : []
  } catch {
    return []
  }
}

/** 池子行里的「N 天 M 板」（statDays / statCount，东方财富涨停池的 zttj）；缺一个或不是正数是 null。 */
function windowOf(row: DatasetRow): LimitWindow | null {
  const days = numberOf(row.statDays)
  const boards = numberOf(row.statCount)
  return days !== null && boards !== null && days >= 1 && boards >= 1 ? { days, boards } : null
}

const windowCells = (window: LimitWindow | null) => ({
  statDays: window?.days ?? null,
  statCount: window?.boards ?? null,
})

export function cnLadderRows(given: CnPools, extras: LadderExtras = {}): DatasetRow[] {
  const pools = fillStreaks(given)
  const extra = (symbol: unknown) => {
    const key = String(symbol)
    const spark = extras.sparks?.get(key)
    return {
      theme: extras.themes?.get(key) ?? null,
      spark: spark && spark.length > 1 ? JSON.stringify(spark) : null,
      reason: extras.reasons?.get(key) ?? null,
    }
  }
  // 池子本来就有的列原样带上（成交额、流通市值、换手四池都有；末封只有涨停池有），给池子明细用，不另开数据集。
  const traded = (row: DatasetRow) => ({
    amount: row.amount ?? null,
    floatMarketCap: row.floatMarketCap ?? null,
    turnoverRate: row.turnoverRate ?? null,
  })
  const sealedByTier = new Map<number, DatasetRow[]>()
  for (const row of pools.limitUp) {
    const tier = Math.max(1, streakOf(row, 'streak') ?? 1)
    sealedByTier.set(tier, [...(sealedByTier.get(tier) ?? []), row])
  }
  const sealedSymbols = new Set(pools.limitUp.map((row) => row.symbol))
  const brokenSymbols = new Set(pools.broken.map((row) => row.symbol))
  const downSymbols = new Set(pools.limitDown.map((row) => row.symbol))
  const tiers = new Set([
    ...sealedByTier.keys(),
    ...pools.prevLimitUp.map((row) => (streakOf(row, 'prevStreak') ?? 0) + 1),
  ])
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
        lastSealedAt: row.lastSealedAt ?? null,
        sealAmount: row.sealAmount ?? null,
        breaks: row.breaks ?? null,
        industry: row.industry ?? null,
        ...traded(row),
        ...summary,
        ...extra(row.symbol),
        ...windowCells(windowOf(row)),
      })
    for (const row of missed)
      rows.push({
        symbol: row.symbol,
        name: row.name,
        tier,
        status: brokenSymbols.has(row.symbol) ? 'broken' : downSymbols.has(row.symbol) ? 'limitDown' : 'missed',
        changePercent: row.changePercent ?? null,
        firstSealedAt: null,
        lastSealedAt: null,
        sealAmount: null,
        breaks: null,
        industry: row.industry ?? null,
        ...traded(row),
        ...summary,
        ...extra(row.symbol),
        // 昨日涨停池的读数当作到昨天为止的（昨天涨停，所以昨天之前没有连着断的天）；今天没封住，往后接一天。
        // 东方财富昨日涨停池的 zttj 是不是到昨天为止，没在真实回包上核对过（沙箱连不上），待核对；模拟源按到昨天为止给。
        ...windowCells(nextWindow(windowOf(row), false)),
      })
  }
  return rows
}
