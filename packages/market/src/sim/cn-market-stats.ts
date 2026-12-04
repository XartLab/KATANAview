// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simTradeDate } from './cn-pools'
import { cnMarketStats, type StockDay } from '../cn-market-stats'
import { previousTradingDay } from '../rules'
import { CN_MARKET_STATS, CN_MARKET_STATS_DATASETS, CN_MARKET_TREND } from '../wire/cn/market-stats'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的大盘指标与趋势强度（#2654）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 每个交易日按日期种子造一个 5000 只票的模拟全市场（涨跌幅、换手、量比），读数用真实源同一个纯函数（cn-market-stats.ts）算，家数加起来对得上。
// 故意留的形状（给界面测试用）：
// - 大盘指标：终点前第 1 个交易日什么都没存（报「没有存档」）；更早的日子像真实源那样由「日线」算（换手两列 null、写原因）。
// - 趋势强度：倒数第二天没有日线存档（各列 null、missing 写原因）；最早的 10 天日线不满 60 天，MA60 与 60 日新高新低是 null。

const PROVIDER = 'sim'
const DAY = 86_400_000
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
/** 模拟全市场的只数：贴近沪深京股票数（约 5400），让读数的量级像真的。 */
const POPULATION = 5000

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

/** 某天的模拟全市场：整体偏向（-1.5% 到 +1.5%）随日子转，个股在它上下散开；20 只停牌。 */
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

const statsRow = (date: string, withTurnover: boolean) => {
  const stats = cnMarketStats(population(date, withTurnover))!
  return {
    ...stats,
    avgChange: stats.avgChange === null ? null : round(stats.avgChange),
    medianChange: stats.medianChange === null ? null : round(stats.medianChange),
    avgTurnover: stats.avgTurnover === null ? null : round(stats.avgTurnover),
    avgVolumeRatio: stats.avgVolumeRatio === null ? null : round(stats.avgVolumeRatio),
    medianVolumeRatio: stats.medianVolumeRatio === null ? null : round(stats.medianVolumeRatio),
    highVolumeShare: stats.highVolumeShare === null ? null : round(stats.highVolumeShare),
  }
}

/** 最近一个交易日之前的第 back 个交易日。 */
function back(date: string, steps: number) {
  let at = date
  for (let step = 0; step < steps; step++) at = previousTradingDay(at, 'cn')
  return at
}

function stats(now: number, requested: string | undefined): DatasetRow {
  const latest = simTradeDate(now, undefined)
  const date = simTradeDate(now, requested)
  if (date === back(latest, 1))
    throw new WireError('source_error', `${date} 没有存档（模拟缺口）`, {
      code: 'source_unsupported',
      text: `${date} 没有存档`,
    })
  const snapshot = date === latest || date === back(latest, 2)
  return {
    date,
    basis: snapshot ? 'snapshot' : 'dayBars',
    ...statsRow(date, snapshot),
    missing: snapshot ? null : 'No snapshot archive for this day; computed from daily bars, so turnover is empty',
  }
}

function trend(end: string, days: number): DatasetRow[] {
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0], 'cn'))
  return dates.map((date, index): DatasetRow => {
    const n = dayIndex(date)
    const gap = days >= 3 && index === dates.length - 2
    const young = index < 10
    const wave = Math.sin(n / 5)
    const slow = Math.sin(n / 13)
    const newHigh60 = Math.round(80 + Math.max(0, wave) * 260 + ((n * 37) % 40))
    const newLow60 = Math.round(60 + Math.max(0, -wave) * 300 + ((n * 23) % 35))
    const row: DatasetRow = {
      date,
      aboveMa5: round(50 + wave * 30),
      aboveMa20: round(50 + (wave * 0.5 + slow * 0.5) * 25),
      aboveMa60: young ? null : round(48 + slow * 18),
      newHigh60: young ? null : newHigh60,
      newLow60: young ? null : newLow60,
      highLowRatio: young ? null : round((newHigh60 / (newHigh60 + newLow60)) * 100),
      ...statsRow(date, index >= dates.length - 5),
      missing: young ? 'Fewer than 60 stored days; MA60 and 60-day highs and lows are empty (simulated)' : null,
    }
    if (!gap) return row
    return Object.fromEntries(
      Object.keys(row).map((key) => [
        key,
        key === 'date' ? date : key === 'missing' ? 'No daily bars stored for this day (simulated gap)' : null,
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
  if (dataset === CN_MARKET_STATS.id) {
    const parsed = CN_MARKET_STATS.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
    const row = stats(now, (parsed.data as { date?: string }).date)
    return { dataset, asOf: now, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows: [row] }
  }
  if (dataset !== CN_MARKET_TREND.id) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_MARKET_TREND.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const end = simTradeDate(now, parsed.data.date)
  return {
    dataset,
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows: trend(end, parsed.data.days ?? 60),
  }
}
