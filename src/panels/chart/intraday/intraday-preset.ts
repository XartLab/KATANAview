// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../../kit/types'
import { chooseTimeframe, set } from '../shared'

// 「分时」预设（#459，#305）：A 股常用的分时图，用现有的基线图组出来，不新增图型。富途的做法作参考（2026-10 读）：
// 昨收为基准、价格轴围绕它上下对称、均价线、成交量。
// - 基线图加「昨收为基准」（baselineAtPrevClose）：基准线画在行情里交易所给的昨收上，价格轴围绕它对称（图表包的 baselinePrice / priceScale.centerOn）；
// - 周期 1 分钟；看几个交易日（1 / 3 / 5，intradayDays）、看哪一天（tradeDate）由 use-intraday-window.ts 摆可见范围（K16，#2671）；
// - 均价线用 VWAP 指标：口径是 Σ(典型价 × 成交量) ÷ Σ成交量，典型价是（高 + 低 + 收）÷ 3，按 UTC 日重置（A 股一个交易日在同一个 UTC 日内）。
//   Bar 没有成交额，所以不是「成交额 ÷ 成交量」；等 #305 定了口径、数据源给了成交额再换；
// - 午休：时间轴按柱的序号排，数据源不出 11:30–13:00 的柱就自然压缩，没有新代码；
// - 倒计时：收盘后和午休时倒计时会数到 UTC 日末，先关掉；会话感知的倒计时属 #193。
// 预设只是一组设置的快捷入口：之后每一项都能在设置里单独改，改回去也不留痕。

/** 均价线用的指标 id。 */
export const INTRADAY_AVERAGE = 'vwap-twap'
/** 只要均价线，不要标准差带（两条带倍数设 0 就是关掉）：分时图上的均价线照 TSP、富途只有一条线，带子会挤满价格轴。 */
export const INTRADAY_AVERAGE_PARAMS = { band1: 0, band2: 0 } as const

/**
 * 分时图的那几项设置（周期之外）：新建一张就是分时的图时（多股对比一键排版，#3005）直接带上，跟点预设得到的一样。
 * 周期另给：timeframe M1。
 */
export const INTRADAY_SETTINGS = {
  barType: 'time',
  timeframe: 'M1',
  chartType: 'baseline',
  baselineAtPrevClose: true,
  axisCountdown: 'off',
} as const

export function applyIntradayPreset(ctx: PanelContext, days?: 1 | 3 | 5) {
  set(ctx, 'barType', INTRADAY_SETTINGS.barType)
  set(ctx, 'chartType', INTRADAY_SETTINGS.chartType)
  set(ctx, 'baselineAtPrevClose', INTRADAY_SETTINGS.baselineAtPrevClose)
  set(ctx, 'axisCountdown', INTRADAY_SETTINGS.axisCountdown)
  const has = ctx.instance.config.layers.some((layer) => layer.ref === INTRADAY_AVERAGE)
  if (!has) ctx.dispatch({ type: 'addLayer', ref: INTRADAY_AVERAGE, params: { ...INTRADAY_AVERAGE_PARAMS } })
  if (days !== undefined) set(ctx, 'intradayDays', String(days))
  if (ctx.settings.barType !== 'time' || ctx.settings.timeframe !== INTRADAY_SETTINGS.timeframe)
    chooseTimeframe(ctx, INTRADAY_SETTINGS.timeframe)
}
