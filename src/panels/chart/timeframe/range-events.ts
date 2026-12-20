// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing } from '@katanaview/chart'
import { parseFrame } from '@katanaview/market/frames'
import { symbolTimeZone } from '@katanaview/market/catalog'
import { newsMarketOf } from '../../kit/news/news-data'
import type { PanelContext } from '../../kit/types'
import { liveCharts } from '../live-charts'
import { rangeDates, rangeStats } from './range-stats'
import { setRailTarget } from '../news/news-rail'

/** 这张图现在能不能做区间事件：有品种、品种所在市场有新闻、图是时间柱。 */
export function rangeEventsAvailable(ctx: PanelContext): boolean {
  const symbol = ctx.instance.symbol
  return symbol !== null && newsMarketOf(symbol) !== null && ctx.settings.barType === 'time'
}

/**
 * 选中日期范围工具后点「区间事件」：区间是起点那根到终点那根的交易日（交易所时区，加密货币 UTC）；区间涨跌与最高最低从图上自己的 K 线算。
 * 拖动图表照旧是平移，不新加刷选手势（我们的图上拖动已经是平移，#2189 第 6 节）。
 */
export function openRangeEvents(ctx: PanelContext, drawing: Drawing) {
  const symbol = ctx.instance.symbol
  const market = symbol === null ? null : newsMarketOf(symbol)
  const chart = liveCharts.get(ctx.instance.id)
  const frame = parseFrame(String(ctx.settings.timeframe))
  if (symbol === null || market === null || !chart || !frame || drawing.kind !== 'date-range') return
  const zone = market === 'crypto' ? 'UTC' : (symbolTimeZone(symbol) ?? 'UTC')
  const [a, b] = drawing.points
  const { from, to } = rangeDates([a.time, b.time], frame, zone)
  setRailTarget(ctx.instance.id, {
    kind: 'range',
    symbol,
    market,
    from,
    to,
    range: rangeStats(chart.mainSeries().bars(), frame, zone, from, to),
  })
}
