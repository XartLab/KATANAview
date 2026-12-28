// SPDX-License-Identifier: AGPL-3.0-only
// A 股盘中分钟条件与回放（#3043，TSP G03「上穿下穿、条件上升沿才触发」、G04「盘中信号回放验证」）：
// 一个条件（特征、比较方式、阈值）在一只股票一天的逐分钟读数上什么时候触发；多只股票 × 多天回放成触发列表，加每只 × 每天的覆盖情况。
// 口径照 tick-stock-panel（提交 e86be45，2026-12-24 读，MIT）写下来的那几条，按我们的架构重写：
// - docs/features.md:125：只用当天已经走完的一分钟；条件输出「当日条件上升沿」——条件由不成立变成立的那一根才触发，当天第一根不触发；
//   特征为 null 判不成立（绝不把数据不足当成 0 去误报）。
// - backend/app/strategy/intraday_signals.py:46：上穿 = 前一根未满足且这一根满足，即前一根 ≤ 阈值、这一根 > 阈值（下穿：前一根 ≥ 阈值、这一根 < 阈值）。
// - backend/app/api/signals.py:337–344 的 /intraday/replay：区间最长 60 天、一次最多 200 只（REPLAY_LIMITS）；按天逐日扫，一天一天独立算（上升沿不跨日）。
// TSP 的判定代码在 tivelo-backtest 包里（PolyForm Noncommercial 与 MIT 双许可，2026-12-24 查 PyPI 0.1.0a8），没有读它的实现、也没拿它跑金样例；
// 金样例的触发由 packages/market/scripts/cn_minute_features_reference.py 照上面两条另写。
//
// 比 TSP 多写的：每次触发带依据（阈值、这一根的读数、前一根的读数）；没触发的标的写原因；回放按标的 × 日写覆盖情况（cn-minute-features.ts 的 dayCoverage），
// 停牌、半天市、缺分钟、超出能回看的范围各写各的，不把缺的分钟当零量。

import {
  barOpenTime,
  dayCoverage,
  FEATURE_UNIT,
  minuteFeatures,
  NEEDS_HIGH_LOW,
  type DayCoverage,
  type MinuteDay,
  type MinuteFeature,
  type MinuteFeatureRow,
} from './cn-minute-features'
import { MINUTE_OP_IDS, MINUTE_REPLAY_MAX_DAYS, MINUTE_REPLAY_MAX_SYMBOLS } from './wire/cn/minute-signals'

export const MINUTE_OPS = MINUTE_OP_IDS
export type MinuteOp = (typeof MINUTE_OPS)[number]

/** 一个条件：特征、比较方式、阈值。阈值跟特征同一个量纲（比例是小数，0.02 是 2%；放量比是倍数；价是元）。 */
export type MinuteCondition = { feature: MinuteFeature; op: MinuteOp; threshold: number }

/** 回放的上限（TSP backend/app/api/signals.py:337 区间 > 60 天报错、:343 标的 > 200 报错）。 */
export const REPLAY_LIMITS = { days: MINUTE_REPLAY_MAX_DAYS, symbols: MINUTE_REPLAY_MAX_SYMBOLS } as const

/** 这一根条件成立不成立：比较类看这一根；上穿下穿看这一根与前一根。null 一律不成立。 */
export function holds(condition: MinuteCondition, value: number | null, prev: number | null): boolean {
  const t = condition.threshold
  switch (condition.op) {
    case 'crossUp':
      return prev !== null && value !== null && prev <= t && value > t
    case 'crossDown':
      return prev !== null && value !== null && prev >= t && value < t
    case 'gt':
      return value !== null && value > t
    case 'gte':
      return value !== null && value >= t
    case 'lt':
      return value !== null && value < t
    case 'lte':
      return value !== null && value <= t
  }
}

export type MinuteHit = { index: number; clock: string; value: number | null; prev: number | null }

/** 一天的触发：条件的上升沿（第 i 根成立、第 i − 1 根不成立），第一根不触发。rows 是这一天走完的柱的读数（按时间）。 */
export function conditionHits(rows: readonly MinuteFeatureRow[], condition: MinuteCondition): MinuteHit[] {
  const hits: MinuteHit[] = []
  let before = false
  rows.forEach((row, index) => {
    const value = row[condition.feature]
    const prev = index > 0 ? rows[index - 1][condition.feature] : null
    const now = holds(condition, value, prev)
    if (index > 0 && now && !before) hits.push({ index, clock: row.clock, value, prev })
    before = now
  })
  return hits
}

/** 一只股票能回看到的范围：from、to 是有分钟数据的最早、最晚交易日（都没有是 null）；error 是取数失败的原话。 */
export type SymbolHistory = {
  symbol: string
  name: string | null
  days: readonly MinuteDay[]
  error?: string
}

/**
 * 一只 × 一天的情况：
 * - ok / 有问题的（coverage.issues）：拿来算了（usable 的）；
 * - outOfRange：比能回看的最早一天还早（数据源给不到那么久，见数据集说明）；
 * - suspended：在能回看的范围里、交易日、却没有这一天的柱；
 * - inProgress：今天还没收盘，只算到走完的最后一分钟（upTo）；
 * - undecidable：这一天只有每分钟收盘价，而条件要真实高低价，判断不了，不算进次数。
 */
export type ReplayDayStatus = 'ok' | 'outOfRange' | 'suspended' | 'unusable' | 'undecidable' | 'error'

export type ReplayDay = {
  symbol: string
  date: string
  status: ReplayDayStatus
  coverage: DayCoverage | null
  /** 盘中：算到哪一分钟（走完的最后一根）。收盘了是 null。 */
  upTo: string | null
  hits: number
  /** 这一天只有每分钟收盘价。 */
  closeOnly: boolean
  error?: string
}

export type ReplayTrigger = {
  symbol: string
  name: string | null
  date: string
  clock: string
  /** 柱的开盘时刻（毫秒 epoch）：图表跳到这一分钟用。 */
  time: number
  value: number | null
  prev: number | null
  closeOnly: boolean
}

/** 没触发的原因：没有数据（取不到或范围外）、有数据但条件没成立过、都不能用（停牌、没从开盘给起）、取数出错。 */
export type NoTriggerReason = 'noData' | 'notMet' | 'unusable' | 'undecidable' | 'error'

export type ReplaySymbol = {
  symbol: string
  name: string | null
  hits: number
  /** hits 里有几次来自只有每分钟收盘价的日子。 */
  closeOnlyHits: number
  /** 一次都没触发时的原因；触发过是 null。 */
  reason: NoTriggerReason | null
  error?: string
}

export type ReplayResult = {
  triggers: ReplayTrigger[]
  days: ReplayDay[]
  symbols: ReplaySymbol[]
}

/**
 * 回放：dates 是区间里的交易日（调用方按交易日历给，升序）；today 与 upTo 是「今天」与今天走完的最后一分钟（盘中）——今天只算到它为止。
 * 每只 × 每天独立：上升沿不跨日（昨天收盘成立、今天第一根成立，今天第一根也不触发）。
 */
export function replayMinuteSignal(
  condition: MinuteCondition,
  histories: readonly SymbolHistory[],
  dates: readonly string[],
  live: { today: string; upTo: string | null } | null = null,
): ReplayResult {
  const triggers: ReplayTrigger[] = []
  const days: ReplayDay[] = []
  const symbols: ReplaySymbol[] = []
  for (const history of histories) {
    const byDate = new Map(history.days.map((day) => [day.date, day]))
    const earliest = history.days.length > 0 ? history.days.map((day) => day.date).sort()[0] : null
    let hits = 0
    let usable = 0
    let closeOnlyHits = 0
    let undecidable = 0
    let failed = history.error
    for (const date of dates) {
      const upTo = live && date === live.today ? live.upTo : null
      if (history.error !== undefined) {
        days.push({ symbol: history.symbol, date, status: 'error', coverage: null, upTo, hits: 0, closeOnly: false })
        continue
      }
      const day = byDate.get(date)
      if (!day) {
        const status: ReplayDayStatus = earliest === null || date < earliest ? 'outOfRange' : 'suspended'
        days.push({ symbol: history.symbol, date, status, coverage: null, upTo, hits: 0, closeOnly: false })
        continue
      }
      if (day.barsError !== undefined) {
        failed ??= day.barsError
        const error = day.barsError
        days.push({
          symbol: history.symbol,
          date,
          status: 'error',
          coverage: null,
          upTo,
          hits: 0,
          closeOnly: false,
          error,
        })
        continue
      }
      const coverage = dayCoverage(day, upTo)
      const closeOnly = day.ohlc === false
      if (!coverage.usable || coverage.present === 0) {
        const status = coverage.issues.includes('suspended') ? 'suspended' : 'unusable'
        days.push({ symbol: history.symbol, date, status, coverage, upTo, hits: 0, closeOnly })
        continue
      }
      if (closeOnly && NEEDS_HIGH_LOW.includes(condition.feature)) {
        undecidable++
        days.push({ symbol: history.symbol, date, status: 'undecidable', coverage, upTo, hits: 0, closeOnly })
        continue
      }
      usable++
      const found = conditionHits(minuteFeatures(day), condition)
      for (const hit of found)
        triggers.push({
          symbol: history.symbol,
          name: history.name,
          date,
          clock: hit.clock,
          time: barOpenTime(date, hit.clock),
          value: hit.value,
          prev: hit.prev,
          closeOnly,
        })
      if (closeOnly) closeOnlyHits += found.length
      hits += found.length
      days.push({ symbol: history.symbol, date, status: 'ok', coverage, upTo, hits: found.length, closeOnly })
    }
    const reason: NoTriggerReason | null =
      hits > 0
        ? null
        : failed !== undefined && usable === 0
          ? 'error'
          : history.days.length === 0 ||
              days.every((day) => day.symbol !== history.symbol || day.status === 'outOfRange')
            ? 'noData'
            : usable === 0
              ? undecidable > 0
                ? 'undecidable'
                : 'unusable'
              : 'notMet'
    symbols.push({
      symbol: history.symbol,
      name: history.name,
      hits,
      closeOnlyHits,
      reason,
      ...(failed !== undefined ? { error: failed } : {}),
    })
  }
  triggers.sort((a, b) => a.time - b.time || a.symbol.localeCompare(b.symbol))
  return { triggers, days, symbols }
}

/** 界面上的阈值（比例按百分数写，2 是 2%）→ 条件里的阈值（小数）；价与倍数不换。 */
export const thresholdFromDisplay = (feature: MinuteFeature, display: number): number =>
  FEATURE_UNIT[feature] === 'ratio' ? display / 100 : display

/** 条件里的阈值 → 界面上的写法。 */
export const thresholdToDisplay = (feature: MinuteFeature, value: number): number =>
  FEATURE_UNIT[feature] === 'ratio' ? Math.round(value * 100 * 1e9) / 1e9 : value
