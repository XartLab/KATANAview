// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertSeries } from '@katanaview/alerts'
import { linePrices, type Bar, type ChartApi, type Drawing } from '@katanaview/chart'
import type { DataSource } from '../../../connections/sources/sources'
import { t } from '@lingui/core/macro'
import type { WatchOffer } from '../../kit/alerts/watch-offer'
import type { MenuEntry, PanelContext } from '../../kit/types'
import { effectiveAdjust } from '../appearance/adjust-mode'
import { isCompare } from '../appearance/compare'
import { drawingLine, drawingName, drawingOffer, layerLines, layerOffer, type OfferBase } from './watch-lines'

// 图上右键 → 「给 RSI 14 加提醒…」「给趋势线加提醒…」（#1991，照 TradingView 右键指标、画线的 Add alert on）。

/** 离线多近算点中了那条线，CSS 像素；跟画线的命中范围一样（图表包 drawings/shared.ts 的 HIT_TOLERANCE）。 */
const NEAR_PX = 6
/** 策略的成交标记，id 是 `mark:series:strategy:<图层>:<第几笔>`；脚本画的标记是 `mark:study:<图层>:<第几个输出>:<第几根>`。 */
const TRADE_MARK = /^mark:series:strategy:(.+):\d+$/
const SCRIPT_MARK = /^mark:study:(.+):(\d+):\d+$/

type AlertChart = Pick<
  ChartApi,
  'panes' | 'studyData' | 'priceToCoordinate' | 'timeToCoordinate' | 'coordinateToTime' | 'mainSeries'
>

/** 右键点中的指标：哪个图层，点在哪条线、哪种标记上（说不准是 undefined）。 */
type LayerHit = { layer: string; pick?: (series: AlertSeries) => boolean }

/** 脚本的输出在图上的键是 `o<槽号>`（analysis/script/study.ts）。 */
const plotKey = (series: AlertSeries): string | null =>
  series.kind === 'study' ? series.plot : series.kind === 'script' ? `o${series.output}` : null

function distance(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const length = dx * dx + dy * dy
  const at = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length))
  return Math.hypot(x - a.x - dx * at, y - a.y - dy * at)
}

/** (x, y)（相对图表左上角）在哪条指标线上；副图里没点在线上的，算点中这个副图的指标。 */
export function studyAt(chart: AlertChart, x: number, y: number): LayerHit | null {
  const pane = chart.panes().find((item) => y >= item.top && y <= item.top + item.height && !item.collapsed)
  if (!pane) return null
  const inPane = chart.studyData().filter((study) => study.pane === pane.id)
  const time = chart.coordinateToTime(x)
  const bars = chart.mainSeries().bars()
  const at = time === null ? -1 : bars.findIndex((bar) => bar.time === time)
  let best: { layer: string; key: string; gap: number } | null = null
  for (const study of at < 0 ? [] : inPane)
    for (const { key, values } of study.plots) {
      const point = (index: number) => {
        const value = values[index]
        const bar = bars[index]
        if (value === null || value === undefined || !bar) return null
        const [px, py] = [chart.timeToCoordinate(bar.time), chart.priceToCoordinate(value, pane.id)]
        return px === null || py === null ? null : { x: px, y: py + pane.top }
      }
      const here = point(at)
      if (!here) continue
      for (const next of [point(at - 1) ?? here, point(at + 1) ?? here]) {
        const gap = distance(x, y, here, next)
        if (gap <= NEAR_PX && gap < (best?.gap ?? Infinity)) best = { layer: study.id, key, gap }
      }
    }
  if (best) {
    const { layer, key } = best
    return { layer, pick: (series) => plotKey(series) === key }
  }
  return pane.id === 'main' || inPane.length === 0 ? null : { layer: inPane[0]!.id }
}

function markAt(hit: string | null): LayerHit | null {
  const trade = hit === null ? null : TRADE_MARK.exec(hit)
  if (trade) return { layer: trade[1]!, pick: (series) => series.kind === 'strategy' }
  const mark = hit === null ? null : SCRIPT_MARK.exec(hit)
  return mark
    ? { layer: mark[1]!, pick: (series) => series.kind === 'script' && series.output === Number(mark[2]) }
    : null
}

export type AlertPoint = {
  x: number
  y: number
  /** 图上命中的可画层（标记）。 */
  hit: string | null
  /** 右键点在图例那一行上：那一行的图层。 */
  legend: string | null
  drawing: Drawing | null
}

const lastOf = (values: readonly (number | null)[]) => {
  for (let index = values.length - 1; index >= 0; index--) if (values[index] !== null) return values[index]!
  return null
}

/** 右键那一处能加的提醒：画线一项、指标一项；加不了的灰着写原因，那里什么都没有就没有这几项。 */
export function alertItems(
  ctx: PanelContext,
  source: Pick<DataSource, 'adjust'> | null,
  chart: AlertChart,
  point: AlertPoint,
): MenuEntry[] {
  const { symbol, config, id: panel } = ctx.instance
  if (symbol === null) return []
  const timed = ctx.settings.barType === 'time' && ctx.settings.chartType !== 'orderFlow'
  const adjust = effectiveAdjust(ctx.settings, source, config.layers)
  const base: OfferBase = {
    interval: String(ctx.settings.timeframe),
    ...(adjust === 'none' ? {} : { adjust }),
    panel,
  }
  const bars: readonly Bar[] = chart.mainSeries().bars()
  const price = bars.at(-1)?.close ?? null
  const data = chart.studyData()
  const last = (series: AlertSeries) => {
    if (series.kind === 'price' || series.kind === 'strategy') return null
    const plot = data.find(({ id }) => id === series.layer)?.plots.find(({ key }) => key === plotKey(series))
    return plot ? lastOf(plot.values) : null
  }
  const item = (name: string, offer: WatchOffer | string): MenuEntry => {
    const reason = timed ? (typeof offer === 'string' ? offer : undefined) : t`只有按时间分的 K 线能加`
    return {
      type: 'item',
      label: t`给「${name}」加提醒…`,
      ...(reason ? { hint: reason, disabled: true } : {}),
      onSelect: () => {
        if (typeof offer !== 'string') ctx.openDialog({ type: 'alert', symbol, watch: offer })
      },
    }
  }
  const layerOf = (id: string) => config.layers.find((layer) => layer.id === id && !isCompare(layer))

  const items: MenuEntry[] = []
  const { drawing } = point
  const line = drawing && drawingLine(drawing, ctx.settings.priceScale === 'log')
  if (drawing && !line) items.push(item(drawingName(drawing), t`这种画线在一根 K 线上没有唯一的价格，不能加提醒`))
  if (drawing && line) {
    const owner = drawing.owner === undefined ? undefined : layerOf(drawing.owner)
    const lines = owner && layerLines(owner, bars)
    const own = lines?.ok ? lines.lines.filter((entry) => !entry.mark) : []
    const offer = drawingOffer(
      base,
      drawing,
      line,
      own.map((entry) => ({ ...entry, last: last(entry.series) })),
      price,
    )
    // 已经走到头的线，建了也马上是「没在监控」。
    const { lower, ended } = linePrices(
      line,
      bars.map((bar) => bar.time),
      line.log,
    )
    const upright = lower.at(-1) === null && line.points.every(({ time }) => time <= bars.at(-1)!.time)
    const reason =
      lines && !lines.ok
        ? lines.reason
        : ended
          ? t`线已经走到头，向右延长再加`
          : upright
            ? t`两个点落在同一根 K 线上，这条线没有价格`
            : null
    items.push(item(offer.line!.label, reason ?? offer))
  }
  const hit: LayerHit | null =
    point.legend !== null
      ? { layer: point.legend }
      : (markAt(point.hit) ?? (drawing ? null : studyAt(chart, point.x, point.y)))
  const layer = hit && layerOf(hit.layer)
  if (layer) {
    const lines = layerLines(layer, bars)
    items.push(
      lines.ok
        ? item(lines.name, layerOffer(base, lines, { price, last, pick: hit.pick }))
        : item(lines.name, lines.reason),
    )
  }
  return items
}
