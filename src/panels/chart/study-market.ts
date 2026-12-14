// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyMarket } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { priceLimitSchedule, rulesFor } from '@katanaview/market/rules'

// 图表包的指标要的品种规则（ChartOptions.market，#2709）：振幅副图的涨跌停参考线要涨跌幅，量比的盘中折算要交易时段。
// 规则跟着品种走（决策记录 0019），从市场包的 rulesFor 取这一刻的那份（板别、ST、新股前几天不设涨跌幅都在里面），图表包不依赖市场包，
// 所以在这里换成它认的形状。算「已交易分钟」的段是连续竞价与收盘集合竞价（开盘集合竞价 9:15–9:25 没有连续成交、9:25–9:30 不撮合，不算；
// 跟 TSP 的 trading_minutes_elapsed 从 9:30 起算一致）。品种没有规则（加密货币交易所等）是 null。
// 涨跌停标记（#2842）逐根要那一天的涨跌幅：priceLimits 是市场包 priceLimitSchedule 按同一套规则表算的沿革（创业板 2020-08-24 改制、
// 主板 ST 2026-07-06、新股上市初期按休市日历数交易日），tickSize 是规则或品种的最小价位（涨跌停价取整、判定容差用）。

export function studyMarket(instrument: Instrument | null | undefined, time: number): StudyMarket | null {
  if (!instrument) return null
  const rules = rulesFor(instrument, time)
  if (!rules) return null
  return {
    priceLimitPercent: rules.priceLimitPercent,
    timeZone: rules.timeZone,
    tickSize: rules.tickSize ?? instrument.tickSize,
    priceLimits: priceLimitSchedule(instrument) ?? [{ from: null, percent: rules.priceLimitPercent }],
    tradingSessions: rules.sessions
      .filter((span) => span.phase === 'continuous' || span.phase === 'close_auction')
      .map(({ from, to }) => ({ from, to })),
  }
}
