// SPDX-License-Identifier: AGPL-3.0-only
// 大盘指标 cn.marketStats 与趋势强度 cn.marketTrend（#2654，标准定义在 market wire/cn/market-stats.ts）。
// - 大盘指标：当天（或不写日期）读全市场快照；往日先读日序列存档里那天收盘后的快照（day-series.ts），没有再由全市场日线存档（day-bars.ts）算，
//   日线没有流通股本，换手两列是 null 并写原因；两样都没有就报「没有存档」，不拿别的日子顶。读数的口径在市场包 cn-market-stats.ts，这里只把行情摆成「每只票一天」。
// - 趋势强度：全由日线存档算，一个交易日一行；站上均线、60 日新高新低的口径照 tick-stock-panel（MIT）market_overview_builder.py 与
//   indicators/pipeline.py（clone 51f0929，2026-12-04 读），只搬口径。价格按交易所昨收换成终点那天的口径（day-bars-calc.ts 的 adjustment），
//   TSP 用的是前复权日线，结果同口径（除权日不当成大跌）。

import { cnMarketStats, snapshotStocks, type MarketStats, type StockDay } from '@katanaview/market/cn-market-stats'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_MARKET_STATS, CN_MARKET_TREND } from '@katanaview/market/wire/cn/market-stats'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { adjustment, endIndex, type Matrix, type Series } from './day-bars-calc.ts'
import { wantedDays } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'

/** 均线的几个窗口。依据: 出处 tick-stock-panel market_overview_builder.py:496-498（above_ma5 / ma20 / ma60）@51f0929。 */
export const MA_WINDOWS = [5, 20, 60] as const
/**
 * 新高新低的回看天数（含当天）。依据: 出处 tick-stock-panel indicators/pipeline.py:448-451（high_60d = close.rolling_max(60)，
 * low_60d = close.rolling_min(60)）与 market_overview_builder.py:499-500（close >= high_60d 是新高）@51f0929。
 */
export const EXTREME_DAYS = 60
/**
 * 量比（日线）= 当日量 ÷ 前 5 个交易日的平均量（不含当天）。依据: 出处 tick-stock-panel indicators/pipeline.py:445-447
 * （volume.shift(1).rolling_mean(5)，「标准量比分母」）@51f0929。
 */
export const VOLUME_RATIO_DAYS = 5
/** 趋势强度默认几天：看板一格放得下两个多月的走势（待定，同 history-tools 的 ROWS 按一屏估，测量票 #1969）。 */
const DEFAULT_DAYS = 60

const ORIGIN = {
  provider: 'local-archive',
  official: false,
  note: 'Built from this machine’s archives (market snapshots and whole-market daily bars); days that were never stored are empty',
}

export const marketTrendSpecs = (): DatasetSpec[] => [
  describeDataset(CN_MARKET_STATS, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  describeDataset(CN_MARKET_TREND, { refresh: { kind: 'interval', seconds: 600 }, origin: ORIGIN }),
]

const valid = (value: number) => Number.isFinite(value) && value > 0
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/** 终点那天有成交（成交量 > 0、有收盘）。日线存档里没有停牌票的行，或那天量是 0。 */
const tradedAt = (series: Series, end: number) => valid(series.volume[end]) && valid(series.close[end])

/** 日线存档里终点那天的全市场 → 每只票一天（换手是 null：日线没有流通股本）。 */
export function matrixStocks(matrix: Matrix, end: number): StockDay[] {
  return matrix.series.map((series) => {
    const traded = tradedAt(series, end)
    const change = traded && valid(series.prev[end]) ? round((series.close[end] / series.prev[end] - 1) * 100, 4) : null
    let volumeRatio: number | null = null
    if (traded && end - VOLUME_RATIO_DAYS >= 0) {
      let sum = 0
      let ok = true
      for (let at = end - VOLUME_RATIO_DAYS; at < end; at++) {
        if (!valid(series.volume[at])) ok = false
        sum += series.volume[at]
      }
      if (ok) volumeRatio = round(series.volume[end] / (sum / VOLUME_RATIO_DAYS), 4)
    }
    return { change, turnover: null, volumeRatio, traded }
  })
}

export type TrendReadings = {
  aboveMa5: number | null
  aboveMa20: number | null
  aboveMa60: number | null
  newHigh60: number | null
  newLow60: number | null
  highLowRatio: number | null
}

/**
 * 终点那天的站上均线占比与 60 日新高新低。分母照 TSP 是当天有成交的全部只数（market_overview_builder.py:618，above_ma5 / total），
 * 窗口不满（新股、窗口里缺日）的票算进分母、不算进分子；一只都判不了的列是 null，不写 0。
 * 高低比 = 新高 ÷（新高 + 新低）× 100。依据: 出处 tick-stock-panel frontend/src/components/dashboard/registry.tsx:168 @51f0929；
 * 两者都是 0 时 TSP 写 50，这里写 null（没有新高新低，不是一半对一半）。
 */
export function trendAt(matrix: Matrix, end: number): TrendReadings {
  const longest = Math.max(EXTREME_DAYS, ...MA_WINDOWS)
  let total = 0
  const above = MA_WINDOWS.map(() => ({ count: 0, judged: 0 }))
  let highs = 0
  let lows = 0
  let extremesJudged = 0
  for (const series of matrix.series) {
    if (!tradedAt(series, end)) continue
    total++
    const factor = adjustment(series, end, longest)
    const close = series.close[end]
    // 往回逐天的调整后收盘；第一个缺的日子之前都不算（adjustment 遇缺日就停，之后是 NaN）。
    let sum = 0
    let best = -Infinity
    let worst = Infinity
    for (let k = 0; k < longest && end - k >= 0; k++) {
      if (Number.isNaN(factor[k]) || !valid(series.close[end - k])) break
      const adjusted = series.close[end - k] * factor[k]
      sum += adjusted
      best = Math.max(best, adjusted)
      worst = Math.min(worst, adjusted)
      MA_WINDOWS.forEach((days, index) => {
        if (k + 1 !== days) return
        above[index].judged++
        if (close >= sum / days) above[index].count++
      })
      if (k + 1 === EXTREME_DAYS) {
        extremesJudged++
        if (close >= best) highs++
        if (close <= worst) lows++
      }
    }
  }
  const share = ({ count, judged }: { count: number; judged: number }) =>
    judged > 0 && total > 0 ? round((count / total) * 100) : null
  const newHigh60 = extremesJudged > 0 ? highs : null
  const newLow60 = extremesJudged > 0 ? lows : null
  return {
    aboveMa5: share(above[0]),
    aboveMa20: share(above[1]),
    aboveMa60: share(above[2]),
    newHigh60,
    newLow60,
    highLowRatio:
      newHigh60 !== null && newLow60 !== null && newHigh60 + newLow60 > 0
        ? round((newHigh60 / (newHigh60 + newLow60)) * 100)
        : null,
  }
}

const EMPTY_STATS: Record<keyof MarketStats, null> = {
  total: null,
  rising: null,
  unchanged: null,
  falling: null,
  strongUp: null,
  strongDown: null,
  up5: null,
  down5: null,
  avgChange: null,
  medianChange: null,
  avgTurnover: null,
  highTurnover: null,
  avgVolumeRatio: null,
  medianVolumeRatio: null,
  highVolumeShare: null,
}

const roundStats = (stats: MarketStats): DatasetRow => ({
  ...stats,
  avgChange: stats.avgChange === null ? null : round(stats.avgChange),
  medianChange: stats.medianChange === null ? null : round(stats.medianChange),
  avgTurnover: stats.avgTurnover === null ? null : round(stats.avgTurnover),
  avgVolumeRatio: stats.avgVolumeRatio === null ? null : round(stats.avgVolumeRatio),
  medianVolumeRatio: stats.medianVolumeRatio === null ? null : round(stats.medianVolumeRatio),
  highVolumeShare: stats.highVolumeShare === null ? null : round(stats.highVolumeShare),
})

export type MarketTrendOptions = {
  /** 当天的全市场快照（cn.snapshot，不写日期）。 */
  snapshot: () => Promise<DatasetTable>
  /** 日序列存档：往日收盘后存下的快照；不给就只有日线。 */
  series?: SeriesStore
  /** 全市场日线存档摆成的矩阵；存档是空的抛原因。 */
  matrix: () => Promise<Matrix>
  now?: () => number
}

export function createMarketTrend(options: MarketTrendOptions) {
  const now = options.now ?? Date.now
  /** 往日快照存档里的换手两列（往日的存档不会再变，算一次留着）。 */
  const turnoverCache = new Map<string, Pick<MarketStats, 'avgTurnover' | 'highTurnover'> | null>()
  const trendCache = new WeakMap<Matrix, Map<number, TrendReadings & { stats: MarketStats | null }>>()

  async function archivedSnapshot(date: string): Promise<DatasetTable | null> {
    return (await options.series?.get(date, 'cn.snapshot'))?.table ?? null
  }

  async function turnoverOf(date: string) {
    if (turnoverCache.has(date)) return turnoverCache.get(date)!
    const table = await archivedSnapshot(date)
    const stats = table ? cnMarketStats(snapshotStocks(table.rows)) : null
    const value = stats ? { avgTurnover: stats.avgTurnover, highTurnover: stats.highTurnover } : null
    if (date < beijingDate(now())) turnoverCache.set(date, value)
    return value
  }

  function dayOf(matrix: Matrix, end: number) {
    let days = trendCache.get(matrix)
    if (!days) trendCache.set(matrix, (days = new Map()))
    let day = days.get(end)
    if (!day) {
      day = { ...trendAt(matrix, end), stats: cnMarketStats(matrixStocks(matrix, end)) }
      days.set(end, day)
    }
    return day
  }

  const table = (dataset: string, asOf: number, provider: string, rows: DatasetRow[]): DatasetTable => ({
    dataset,
    asOf,
    availableAt: now(),
    source: { provider, fallback: false },
    rows,
  })

  return {
    /** 某个交易日的读数；不写日期或写今天及以后是此刻的快照。 */
    async stats(date: string | undefined): Promise<DatasetTable> {
      const today = beijingDate(now())
      if (date === undefined || date >= today) {
        const snapshot = await options.snapshot()
        const stats = cnMarketStats(snapshotStocks(snapshot.rows))
        if (!stats)
          throw new WireError('source_error', '全市场快照里没有一只有成交的票，算不了大盘指标', {
            code: 'not_ready',
            text: '快照里没有成交',
          })
        return table(CN_MARKET_STATS.id, snapshot.asOf, snapshot.source.provider, [
          {
            date: beijingDate(snapshot.asOf),
            basis: 'snapshot',
            ...roundStats(stats),
            missing: null,
          },
        ])
      }
      const archived = await archivedSnapshot(date)
      const fromSnapshot = archived ? cnMarketStats(snapshotStocks(archived.rows)) : null
      if (archived && fromSnapshot)
        return table(CN_MARKET_STATS.id, archived.asOf, 'local-archive', [
          { date, basis: 'snapshot', ...roundStats(fromSnapshot), missing: null },
        ])
      const matrix = await options.matrix().catch(() => null)
      const end = matrix ? endIndex(matrix, date) : null
      const fromBars = matrix && end !== null ? cnMarketStats(matrixStocks(matrix, end)) : null
      if (!fromBars)
        throw new WireError(
          'source_error',
          `${date} 没有存档：那天收盘后的全市场快照没存过，全市场日线存档里也没有这一天（只存最近 260 个交易日）`,
          { code: 'source_unsupported', text: `${date} 没有存档` },
        )
      return table(CN_MARKET_STATS.id, closeOf(date), 'local-archive', [
        {
          date,
          basis: 'dayBars',
          ...roundStats(fromBars),
          missing:
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
            '那天没有全市场快照存档，读数由全市场日线算：换手算不了（日线没有流通股本），量比是当日量 ÷ 前 5 日均量',
        },
      ])
    },

    /** 到 end 为止的 days 个交易日，从早到晚；end 不写是日线存档里最近的一天。 */
    async trend(days = DEFAULT_DAYS, end?: string): Promise<DatasetTable> {
      const matrix = await options.matrix()
      const latestStored = endIndex(matrix, undefined)
      const fallback =
        latestStored === null ? previousTradingDay(beijingDate(now()), 'cn') : matrix.calendar[latestStored]
      // 只有没写日期时才取日线存档里最近的一天；写了日期就按写的来（#2656 审查）：那天还没存档时这一行照样在、各列空着写原因，
      // 不悄悄换成前一天。将来的日子没有可说的，按今天算。
      const today = beijingDate(now())
      const wanted = end === undefined ? fallback : end > today ? today : end
      const last = isTradingDay(wanted, 'cn') ? wanted : previousTradingDay(wanted, 'cn')
      const dates = wantedDays(last, days).reverse()
      const rows = await Promise.all(
        dates.map(async (date): Promise<DatasetRow> => {
          const at = endIndex(matrix, date)
          if (at === null)
            return {
              date,
              aboveMa5: null,
              aboveMa20: null,
              aboveMa60: null,
              newHigh60: null,
              newLow60: null,
              highLowRatio: null,
              ...EMPTY_STATS,
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
              missing: '没有这一天的全市场日线存档',
            }
          const { stats, ...trend } = dayOf(matrix, at)
          const turnover = await turnoverOf(date)
          const missing: string[] = []
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          if (!turnover) missing.push('没有那天的全市场快照存档，换手两列空着')
          if (trend.aboveMa60 === null || trend.newHigh60 === null)
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            missing.push('日线存档到这天还不满 60 个交易日，MA60 与 60 日新高新低判不了')
          return {
            date,
            ...trend,
            ...(stats ? roundStats(stats) : EMPTY_STATS),
            avgTurnover:
              turnover?.avgTurnover === undefined || turnover.avgTurnover === null ? null : round(turnover.avgTurnover),
            highTurnover: turnover?.highTurnover ?? null,
            missing: missing.length > 0 ? missing.join('; ') : null,
          }
        }),
      )
      return table(CN_MARKET_TREND.id, closeOf(dates.at(-1) ?? last), 'tdx', rows)
    },
  }
}
