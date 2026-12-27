// SPDX-License-Identifier: AGPL-3.0-only
import {
  inferPrecision,
  SERIES_TYPES,
  type ChartRegion,
  type SeriesType,
} from '@katanaview/chart'
import { liveCharts } from '../live-charts'

/**
 * 图上 (clientX, clientY) 那里主图的价（右键菜单「在这个价添加告警」用），按图的价格精度取整；不在主图上、不是正数时是 null。
 * 价格轴还没按第一批 K 线排好（visiblePriceRange() 是 null，排版在下一帧）时，coordinateToPrice 用的是初始的 0 到 1 的范围，
 * 算出来是 0.1 这种假价（#977），这时也是 null。
 */
export function chartPriceAt(id: string, clientY: number): number | null {
  const chart = liveCharts.get(id)
  if (!chart || chart.visiblePriceRange() === null) return null
  const main = chart.panes()[0]
  const y = clientY - chart.element.getBoundingClientRect().top
  if (!main || y < main.top || y > main.top + main.height) return null
  const price = chart.coordinateToPrice(y - main.top, main.id)
  if (price === null) return null
  const rounded = Number(price.toFixed(chart.options().precision ?? inferPrecision(chart.mainSeries().bars())))
  return rounded > 0 ? rounded : null
}

/** 图建出来了、价格轴还没排好（chartPriceAt 因此给 null）：等价格轴排好再取价就有了。 */
export const chartPricePending = (id: string): boolean => liveCharts.get(id)?.visiblePriceRange() === null

/** 图上价格的小数位（设置里的精度；没有就按已载入的柱推）。图还没建出来按 2 位。 */
export const chartPrecision = (id: string): number => {
  const chart = liveCharts.get(id)
  return chart ? (chart.options().precision ?? inferPrecision(chart.mainSeries().bars())) : 2
}

/** 图上已经载入的柱数（导出数据有没有东西可导）；图还没建出来是 0。 */
export const chartBarCount = (id: string): number => liveCharts.get(id)?.mainSeries().bars().length ?? 0

/** 图上 (clientX, clientY) 落在图的哪儿（价格轴、绘图区等；右键菜单按它选菜单）；还没有引擎时 null。 */
export function chartRegionAt(id: string, clientX: number, clientY: number): ChartRegion | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  const box = chart.element.getBoundingClientRect()
  return chart.regionAt(clientX - box.left, clientY - box.top)
}

/** 图上 (clientX, clientY) 命中的可画层的 id（右键菜单认点中的是哪条交易线）；没命中、还没有引擎时 null。 */
export function chartHitAt(id: string, clientX: number, clientY: number): string | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  const box = chart.element.getBoundingClientRect()
  return chart.hitAt(clientX - box.left, clientY - box.top)
}

/** 图上 clientX 落在哪一根 K 线的时间段 [from, to)（右键菜单认这一根上有哪些成交，#1992）；不在柱上、没有引擎时 null。 */
export function chartBarSpanAt(id: string, clientX: number): { from: number; to: number } | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  const time = chart.coordinateToTime(clientX - chart.element.getBoundingClientRect().left)
  const bars = chart.mainSeries().bars()
  if (time === null || bars.length < 2) return null
  let index = -1
  for (let at = 0; at < bars.length && bars[at].time <= time; at += 1) index = at
  if (index < 0) return null
  const next = bars[index + 1]
  const to = next ? next.time : bars[index].time + (bars[index].time - bars[index - 1]?.time || 60_000)
  // 最后一根右边的空白处（时间已经过了这一根的时间段）不归到最后一根
  return time < to ? { from: bars[index].time, to } : null
}

/** 命中的标记（序列标记、脚本标记，命中 id 以 `mark:` 开头）的说明与价；不是标记或这张图没了是 null。 */
export function chartMarkAt(
  id: string,
  clientX: number,
  clientY: number,
): { tooltip: string | null; value: number } | null {
  const chart = liveCharts.get(id)
  if (!chart) return null
  const box = chart.element.getBoundingClientRect()
  const hit = chart.hitAt(clientX - box.left, clientY - box.top)
  if (hit === null || !hit.startsWith('mark:')) return null
  const info = chart.hitInfo(hit)
  return info && info.value !== null ? { tooltip: info.tooltip, value: info.value } : null
}

/** 最新一根的收盘价（Alt+A 在现价建告警用，照 TradingView）。 */
export const chartLastPrice = (id: string): number | null =>
  liveCharts.get(id)?.mainSeries().bars().at(-1)?.close ?? null

export const isNativeSeries = (type: unknown): type is SeriesType => (SERIES_TYPES as readonly unknown[]).includes(type)

