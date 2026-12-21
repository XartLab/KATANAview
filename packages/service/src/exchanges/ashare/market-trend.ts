// SPDX-License-Identifier: AGPL-3.0-only
// 大盘指标 cn.marketStats 与趋势强度 cn.marketTrend（#2654，标准定义在 market wire/cn/market-stats.ts）。口径全在市场包 cn-market-stats.ts，
// 这里只把行情摆成「每只票一天」：
// - 大盘指标：当天（或不写日期）读全市场快照；往日先读日序列存档里那天收盘后的快照（day-series.ts），没有再由全市场日线存档（day-bars.ts）算，
//   日线没有流通股本，换手两列是 null 并写原因；两样都没有就报「没有存档」，不拿别的日子顶。
// - 趋势强度：全由日线存档算，一个交易日一行。价格按交易所昨收换成那天的口径（day-bars-calc.ts 的 adjustment；TSP 用前复权日线，同口径，
//   除权日不当成大跌）。往日的换手两列读快照存档，没存过的写原因。

import {
  cnMarketStats,
  cnTrendReadings,
  dailyVolumeRatio,
  dayChangePercent,
  EXTREME_DAYS,
  MA_WINDOWS,
  snapshotStocks,
  VOLUME_RATIO_DAYS,
  type MarketStats,
  type StockDay,
  type TrendReadings,
  type TrendStock,
} from '@katanaview/market/cn-market-stats'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_MARKET_STATS, CN_MARKET_TREND } from '@katanaview/market/wire/cn/market-stats'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { adjustment, endIndex, type Matrix, type Series } from './day-bars-calc.ts'
import { wantedDays } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'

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
const round = (value: number | null, digits = 2) =>
  value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits

/** 终点那天有成交（成交量 > 0、有收盘）。日线存档里没有停牌票的行，或那天量是 0。 */
const tradedAt = (series: Series, end: number) => valid(series.volume[end]) && valid(series.close[end])

/** 从 end 往回 back 天的一列（[0] 是 end），越过日历开头的是 NaN。 */
function backwards(values: Float64Array, end: number, back: number): Float64Array {
  const out = new Float64Array(back).fill(Number.NaN)
  for (let k = 0; k < back && end - k >= 0; k++) out[k] = values[end - k]
  return out
}

/** 日线存档里终点那天的全市场 → 每只票一天（换手是 null：日线没有流通股本；量比是当日量 ÷ 前 5 日均量）。 */
export function matrixStocks(matrix: Matrix, end: number): StockDay[] {
  return matrix.series.map((series) => {
    const traded = tradedAt(series, end)
    return {
      traded,
      // 涨跌幅按快照的两位小数取整后再比阈值（dayChangePercent 的依据），不然浮点误差把 10 → 10.5 算进涨 >5%。
      change: traded ? dayChangePercent(series.close[end], series.prev[end]) : null,
      turnover: null,
      volumeRatio: traded ? dailyVolumeRatio(backwards(series.volume, end, VOLUME_RATIO_DAYS + 1)) : null,
    }
  })
}

/** 日线存档里终点那天的全市场 → 趋势强度要的每只票（调整后的收盘，从终点往回，缺日是 NaN）。 */
export function matrixTrendStocks(matrix: Matrix, end: number): TrendStock[] {
  const longest = Math.max(EXTREME_DAYS, ...MA_WINDOWS)
  return matrix.series.map((series) => {
    const factor = adjustment(series, end, longest)
    const closes = backwards(series.close, end, longest).map((value, k) => value * factor[k])
    return { traded: tradedAt(series, end), closes }
  })
}

const STATS_KEYS = [
  'total',
  'rising',
  'unchanged',
  'falling',
  'strongUp',
  'strongDown',
  'up5',
  'down5',
  'avgChange',
  'medianChange',
  'avgTurnover',
  'highTurnover',
  'avgVolumeRatio',
  'medianVolumeRatio',
  'highVolumeShare',
] as const satisfies readonly (keyof MarketStats)[]
const TREND_KEYS = [
  'aboveMa5',
  'aboveMa20',
  'aboveMa60',
  'newHigh60',
  'newLow60',
  'highLowRatio',
] as const satisfies readonly (keyof TrendReadings)[]
const EMPTY = Object.fromEntries([...TREND_KEYS, ...STATS_KEYS].map((key) => [key, null]))

/** 读数上线前取两位小数（家数本来是整数）。 */
const statsRow = (stats: MarketStats | null): DatasetRow =>
  Object.fromEntries(STATS_KEYS.map((key) => [key, stats === null ? null : round(stats[key])]))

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
  /** 一份矩阵里每一天的读数（矩阵换了，即存档多了一天，就是新的一份）。 */
  const dayCache = new WeakMap<Matrix, Map<number, { trend: TrendReadings; stats: MarketStats | null }>>()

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
    let days = dayCache.get(matrix)
    if (!days) dayCache.set(matrix, (days = new Map()))
    let day = days.get(end)
    if (!day) {
      day = {
        trend: cnTrendReadings(matrixTrendStocks(matrix, end)),
        stats: cnMarketStats(matrixStocks(matrix, end)),
      }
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
          { date: beijingDate(snapshot.asOf), basis: 'snapshot', ...statsRow(stats), missing: null },
        ])
      }
      const archived = await archivedSnapshot(date)
      const fromSnapshot = archived ? cnMarketStats(snapshotStocks(archived.rows)) : null
      if (archived && fromSnapshot)
        return table(CN_MARKET_STATS.id, archived.asOf, 'local-archive', [
          { date, basis: 'snapshot', ...statsRow(fromSnapshot), missing: null },
        ])
      const matrix = await options.matrix().catch(() => null)
      const end = matrix ? endIndex(matrix, date) : null
      const fromBars = matrix && end !== null ? dayOf(matrix, end).stats : null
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
          ...statsRow(fromBars),
          missing:
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给 Agent 与「原数」看；界面按 basis 用当前语言写
            '那天没有全市场快照存档，读数由全市场日线算：换手算不了（日线没有流通股本），量比是当日量 ÷ 前 5 日均量',
        },
      ])
    },

    /** 到 end 为止的 days 个交易日，从早到晚；end 不写是日线存档里最近的一天。 */
    async trend(days = DEFAULT_DAYS, end?: string): Promise<DatasetTable> {
      const matrix = await options.matrix()
      const latestStored = endIndex(matrix, undefined)
      const today = beijingDate(now())
      const fallback = latestStored === null ? previousTradingDay(today, 'cn') : matrix.calendar[latestStored]
      // 只有没写日期时才取日线存档里最近的一天；写了日期就按写的来：那天还没存档时这一行照样在、各列空着写原因，
      // 不悄悄换成前一天（#2656 审查）。将来的日子没有可说的，按今天算。
      const wanted = end === undefined ? fallback : end > today ? today : end
      const last = isTradingDay(wanted, 'cn') ? wanted : previousTradingDay(wanted, 'cn')
      const dates = wantedDays(last, days).reverse()
      const rows = await Promise.all(
        dates.map(async (date): Promise<DatasetRow> => {
          const at = endIndex(matrix, date)
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          if (at === null) return { date, ...EMPTY, missing: '没有这一天的全市场日线存档' }
          const { trend, stats } = dayOf(matrix, at)
          const turnover = await turnoverOf(date)
          const missing: string[] = []
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          if (!turnover) missing.push('没有那天的全市场快照存档，换手两列空着')
          if (trend.aboveMa60 === null || trend.newHigh60 === null)
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            missing.push('日线存档到这天还不满 60 个交易日，MA60 与 60 日新高新低判不了')
          return {
            date,
            ...Object.fromEntries(TREND_KEYS.map((key) => [key, round(trend[key])])),
            ...statsRow(stats),
            avgTurnover: round(turnover?.avgTurnover ?? null),
            highTurnover: turnover?.highTurnover ?? null,
            missing: missing.length > 0 ? missing.join('; ') : null,
          }
        }),
      )
      return table(CN_MARKET_TREND.id, closeOf(dates.at(-1) ?? last), 'tdx', rows)
    },
  }
}
