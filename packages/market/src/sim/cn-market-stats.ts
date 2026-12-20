// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simTradeDate } from './cn-pools'
import { cnMarketStats, type MarketStats, type StockDay } from '../cn-market-stats'
import { previousTradingDay } from '../rules'
import { CN_MARKET_STATS, CN_MARKET_STATS_DATASETS, CN_MARKET_TREND } from '../wire/cn/market-stats'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的大盘指标与趋势强度（#2654）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 每个交易日按日期种子造一个 5000 只票的模拟全市场（涨跌幅、换手、量比，其中 20 只停牌），读数用真实源同一个纯函数（cn-market-stats.ts）算，家数加起来对得上；
// 站上均线与新高新低是按日期造的波动（模拟全市场没有逐只的历史价）。同一天取几次、换区间取，数都一样。
// 故意留的形状（给界面看最坏情况）：
// - 存档只回到最近的第 SIM_ARCHIVE_DAYS 个交易日：更早的日子大盘指标报「没有存档」，趋势强度那几行全空、写原因；
//   存档头 59 天日线不满 60 天，MA60 与 60 日新高新低是 null（区间选 120、250 时看得到）。
// - 最近一个交易日的前一天什么都没存（大盘指标报「没有存档」，趋势强度那一行全空、写原因，横轴不少那一天）。
// - 快照存档只有最近 5 个交易日（缺口那天除外）：更早的日子大盘指标「由日线算」、换手两列空着，趋势强度的高换手也空着。

const PROVIDER = 'sim'
const DAY = 86_400_000
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
/** 模拟全市场的只数：贴近沪深京股票数（约 5400），让读数的量级像真的。 */
const POPULATION = 5000
/** 模拟存档的天数：同真实源的日线存档（最近 260 个交易日，service day-bars.ts 的 KEEP_DAYS）。 */
const SIM_ARCHIVE_DAYS = 260
/** 快照存档几天（模拟值，演示「由日线算、换手缺」用）。 */
const SNAPSHOT_DAYS = 5

export const simCnMarketStatsSpecs = (): DatasetSpec[] =>
  CN_MARKET_STATS_DATASETS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  )

export const isSimCnMarketStats = (dataset: string): boolean =>
  CN_MARKET_STATS_DATASETS.some((definition) => definition.id === dataset)

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/** 线性同余：同一个种子每次给同一串数。 */
function random(seed: number) {
  let state = (seed * 2_654_435_761) >>> 0 || 1
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

/** 某天的模拟全市场：整体偏向（−1.5% 到 +1.5%）随日子转，个股在它上下散开；头 20 只停牌。 */
function population(date: string, withTurnover: boolean): StockDay[] {
  const n = dayIndex(date)
  const bias = Math.sin(n / 5) * 1.5
  const next = random(n)
  return Array.from({ length: POPULATION }, (_, index): StockDay => {
    if (index < 20) return { change: 0, turnover: null, volumeRatio: null, traded: false }
    const spread = (next() + next() + next() - 1.5) * 4
    const change = round(Math.max(-10, Math.min(10, bias + spread)))
    return {
      change,
      turnover: withTurnover ? round(0.3 + next() ** 2 * 12) : null,
      volumeRatio: round(0.4 + next() * 1.6 + Math.max(0, bias) * 0.2),
      traded: true,
    }
  })
}

const STATS_KEYS: readonly (keyof MarketStats)[] = [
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
]

/** 一天的读数算一次留着（区间 250 天时一次要算 250 个五千只的全市场）。同一天的数不变，留多少都对，按天数封顶。 */
const statsCache = new Map<string, DatasetRow>()
const statsRow = (date: string, withTurnover: boolean): DatasetRow => {
  const key = `${date}|${withTurnover}`
  let row = statsCache.get(key)
  if (!row) {
    const stats = cnMarketStats(population(date, withTurnover))!
    row = Object.fromEntries(STATS_KEYS.map((name) => [name, stats[name] === null ? null : round(stats[name])]))
    if (statsCache.size >= SIM_ARCHIVE_DAYS * 2) statsCache.delete(statsCache.keys().next().value!)
    statsCache.set(key, row)
  }
  return row
}

/** date 往前数第 steps 个交易日。 */
function back(date: string, steps: number) {
  let at = date
  for (let step = 0; step < steps; step++) at = previousTradingDay(at, 'cn')
  return at
}

/** 模拟存档的形状：哪天没存、哪天只有日线、哪天有快照、哪天日线不满 60 天。 */
function archiveOf(latest: string) {
  const gap = back(latest, 1)
  const first = back(latest, SIM_ARCHIVE_DAYS - 1)
  const full = back(latest, SIM_ARCHIVE_DAYS - 60)
  const snapshotFrom = back(latest, SNAPSHOT_DAYS - 1)
  return {
    stored: (date: string) => date >= first && date !== gap,
    snapshot: (date: string) => date >= snapshotFrom && date !== gap,
    /** 日线够 60 天（存档头 59 天不够）。 */
    full: (date: string) => date >= full,
  }
}

function stats(now: number, requested: string | undefined): DatasetRow {
  const latest = simTradeDate(now, undefined)
  const date = simTradeDate(now, requested)
  const archive = archiveOf(latest)
  if (!archive.stored(date))
    throw new WireError('source_error', `${date} 没有存档（模拟）`, {
      code: 'source_unsupported',
      text: `${date} 没有存档`,
    })
  const snapshot = archive.snapshot(date)
  return {
    date,
    basis: snapshot ? 'snapshot' : 'dayBars',
    ...statsRow(date, snapshot),
    missing: snapshot ? null : 'No snapshot archive for this day; computed from daily bars, so turnover is empty',
  }
}

function trend(latest: string, end: string, days: number): DatasetRow[] {
  const archive = archiveOf(latest)
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0], 'cn'))
  return dates.map((date): DatasetRow => {
    const n = dayIndex(date)
    const wave = Math.sin(n / 5)
    const slow = Math.sin(n / 13)
    const full = archive.full(date)
    const newHigh60 = Math.round(80 + Math.max(0, wave) * 260 + ((n * 37) % 40))
    const newLow60 = Math.round(60 + Math.max(0, -wave) * 300 + ((n * 23) % 35))
    const row: DatasetRow = {
      date,
      aboveMa5: round(50 + wave * 30),
      aboveMa20: round(50 + (wave * 0.5 + slow * 0.5) * 25),
      aboveMa60: full ? round(48 + slow * 18) : null,
      newHigh60: full ? newHigh60 : null,
      newLow60: full ? newLow60 : null,
      highLowRatio: full ? round((newHigh60 / (newHigh60 + newLow60)) * 100) : null,
      ...statsRow(date, archive.snapshot(date)),
      missing: full ? null : 'Fewer than 60 stored days; MA60 and 60-day highs and lows are empty (simulated)',
    }
    if (archive.stored(date)) return row
    return Object.fromEntries(
      Object.keys(row).map((key) => [
        key,
        key === 'date' ? date : key === 'missing' ? 'No daily bars stored for this day (simulated)' : null,
      ]),
    )
  })
}

/** 取一张模拟数据集；参数不对抛 invalid_request。 */
export async function querySimCnMarketStats(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const now = clock.now()
  const table = (rows: DatasetRow[]): DatasetTable => ({
    dataset,
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  })
  if (dataset === CN_MARKET_STATS.id) {
    const parsed = CN_MARKET_STATS.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
    return table([stats(now, parsed.data.date)])
  }
  if (dataset !== CN_MARKET_TREND.id) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_MARKET_TREND.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const latest = simTradeDate(now, undefined)
  return table(trend(latest, simTradeDate(now, parsed.data.date), parsed.data.days ?? 60))
}
