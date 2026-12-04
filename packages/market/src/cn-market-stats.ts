// SPDX-License-Identifier: AGPL-3.0-only
// 大盘指标（#2654，TSP 对齐表 D04、D05、D07；复盘吧 Z01 的涨跌中位与 ±5% 家数）：一个交易日里全市场每只票的涨跌幅、换手、量比 → 一行读数。
// 纯函数，本机服务（当天的全市场快照、快照存档、全市场日线存档）与模拟源跑同一份，口径只有这一处。
// 口径照 tick-stock-panel（MIT）backend/app/services/market_overview_builder.py 的 build_overview（clone 51f0929，2026-12-04 读），
// 只搬口径，不搬代码；那边的涨跌幅是小数（0.03 = 3%），这里是百分数。各阈值的出处写在常量上。

/** 一只票一天：涨跌幅（%）、换手率（%）、量比；拿不到的是 null。traded 为假是真停牌，不计入任何一项。 */
export type StockDay = {
  change: number | null
  turnover: number | null
  volumeRatio: number | null
  traded: boolean
}

/**
 * 强势 / 弱势：涨跌幅 ≥ +3% / ≤ −3%。
 * 依据: 出处 tick-stock-panel market_overview_builder.py:470-471（strong_up = change_pct >= 0.03，strong_down <= -0.03）@51f0929；
 * 界面写法见 frontend/src/components/dashboard/registry.tsx:125（「强势 / 弱势」，副标「涨跌 ≥3%」）。
 */
export const STRONG_MOVE = 3
/**
 * 大涨 / 大跌：涨跌幅 > +5% / < −5%（严格大于）。
 * 依据: 出处 复盘吧（84x.cn）市场全景的「涨 >5%」「跌 >5%」两格（对齐表 docs/parity/fupanba.md Z01，2026-11-12 读页面）；它没公开边界取不取等，按字面取严格大于（待核对）。
 */
export const BIG_MOVE = 5
/** 高换手：换手率 ≥ 5%。依据: 出处 tick-stock-panel market_overview_builder.py:508（high_turnover = turnover_rate >= 5）@51f0929。 */
export const HIGH_TURNOVER = 5
/** 放量：量比 ≥ 1.5。依据: 出处 tick-stock-panel market_overview_builder.py:552（high_vol_ratio = vol_ratio_5d >= 1.5）@51f0929。 */
export const HIGH_VOLUME_RATIO = 1.5

export type MarketStats = {
  /** 当天有成交的只数（真停牌不算）：下面各项占比的分母。 */
  total: number
  rising: number
  unchanged: number
  falling: number
  strongUp: number
  strongDown: number
  up5: number
  down5: number
  /** 平均 / 中位涨跌（%）；没有一只有涨跌幅是 null。 */
  avgChange: number | null
  medianChange: number | null
  /** 平均换手（%）与高换手只数；没有一只有换手率是 null（不是 0）。 */
  avgTurnover: number | null
  highTurnover: number | null
  /** 平均 / 中位量比与放量占比（%，分母是 total）；没有一只有量比是 null。 */
  avgVolumeRatio: number | null
  medianVolumeRatio: number | null
  highVolumeShare: number | null
}

const finite = (value: number | null): value is number => value !== null && Number.isFinite(value)
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
/** 中位数取排序后第 n // 2 个，不取两数平均。依据: 出处 tick-stock-panel market_overview_builder.py:469（median_pct = sorted(pct)[len // 2]）@51f0929。 */
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** 全市场一天 → 读数。没有一只有成交时返回 null（不给一行全是 0 的读数）。 */
export function cnMarketStats(stocks: readonly StockDay[]): MarketStats | null {
  const traded = stocks.filter((stock) => stock.traded)
  const total = traded.length
  if (total === 0) return null
  const changes = traded.map((stock) => stock.change).filter(finite)
  const turnovers = traded.map((stock) => stock.turnover).filter(finite)
  const ratios = traded.map((stock) => stock.volumeRatio).filter(finite)
  const count = (values: readonly number[], test: (value: number) => boolean) => values.filter(test).length
  const rising = count(changes, (value) => value > 0)
  const falling = count(changes, (value) => value < 0)
  return {
    total,
    rising,
    // 平盘 = 总数 − 涨 − 跌（TSP 同，flat = total − up − down）：没有涨跌幅的有成交票算平盘。
    unchanged: total - rising - falling,
    falling,
    strongUp: count(changes, (value) => value >= STRONG_MOVE),
    strongDown: count(changes, (value) => value <= -STRONG_MOVE),
    up5: count(changes, (value) => value > BIG_MOVE),
    down5: count(changes, (value) => value < -BIG_MOVE),
    avgChange: changes.length > 0 ? round(mean(changes), 4) : null,
    medianChange: changes.length > 0 ? round(median(changes), 4) : null,
    avgTurnover: turnovers.length > 0 ? round(mean(turnovers), 4) : null,
    highTurnover: turnovers.length > 0 ? count(turnovers, (value) => value >= HIGH_TURNOVER) : null,
    avgVolumeRatio: ratios.length > 0 ? round(mean(ratios), 4) : null,
    medianVolumeRatio: ratios.length > 0 ? round(median(ratios), 4) : null,
    highVolumeShare:
      ratios.length > 0 ? round((count(ratios, (value) => value >= HIGH_VOLUME_RATIO) / total) * 100, 4) : null,
  }
}

type SnapshotRow = Readonly<Record<string, unknown>>
const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 全市场快照（cn.snapshot 的行，涨跌幅、换手率是百分数）→ 每只票一天。
 * 真停牌 = 没有成交量、涨跌幅也是 0 或没有。依据: 出处 tick-stock-panel market_overview_builder.py:449-452（volume > 0 or change_pct != 0 才留）@51f0929。
 */
export function snapshotStocks(rows: readonly SnapshotRow[]): StockDay[] {
  return rows.map((row) => {
    const change = numberOf(row.changePercent)
    return {
      change,
      turnover: numberOf(row.turnoverRate),
      volumeRatio: numberOf(row.volumeRatio),
      traded: (numberOf(row.volume) ?? 0) > 0 || (change ?? 0) !== 0,
    }
  })
}
