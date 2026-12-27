// SPDX-License-Identifier: AGPL-3.0-only
import type { SeriesMarker, TradeLink } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { parseScript, SCRIPT_REF, type ScriptDefinition } from '../../../analysis/script/definition'
import { declaresStrategy } from '../../../analysis/pine/declaration'
import type { BacktestResult, BacktestTrade } from '../../../connections/sources/research'
import { parseFrame } from '@katanaview/market/frames'
import type { Layer } from '../../kit/types'
import { publishStrategyRun, strategyRun, type StrategyRun } from '../../kit/order/strategy-runs'
import type { TradeFocus } from '../../kit/order/trade-focus'
import { CLUSTER_THRESHOLD, type MarkerStyle } from '../../kit/order/tester-view'
import { pineSource } from './studies'

// 图上脚本策略（StrategyOverlay）的纯逻辑：哪些图层是策略、成交怎么画成序列标记。

export type StrategyLayer = {
  layer: Layer
  definition: ScriptDefinition & { strategy: NonNullable<ScriptDefinition['strategy']> }
}

/** 最小价位 → 十进制写法（服务只认 \d+(.\d+)?，1e-7 这种要展开）；不知道是 "0"（滑点就加不上，报告属性页照写）。 */
export const tickText = (tick: number): string => {
  if (!(tick > 0)) return '0'
  const text = tick.toFixed(12).replace(/0+$/, '').replace(/\.$/, '')
  return text === '' ? '0' : text
}

/** 超过一天的 K 线没有日频收益。非时间柱仍按日内处理。 */
export function intervalCadence(timeFrame: string | null): 'intraday' | 'daily' | 'coarse' {
  const frame = timeFrame === null ? null : parseFrame(timeFrame)
  if (!frame) return 'intraday'
  if (frame.unit === 'D') return frame.n === 1 ? 'daily' : 'coarse'
  return frame.unit === 'W' || frame.unit === 'MN' ? 'coarse' : 'intraday'
}

/** 报告保留隐藏的策略页签；回放与绘图只看可见层。 */
export function strategyLayers(layers: readonly Layer[], includeHidden = false): StrategyLayer[] {
  return layers.flatMap((layer) => {
    if (layer.ref !== SCRIPT_REF || (!includeHidden && layer.hidden) || !layer.script) return []
    const check = parseScript(layer.script)
    return check.ok && check.definition.strategy
      ? [{ layer, definition: check.definition as StrategyLayer['definition'] }]
      : []
  })
}

export function pineStrategyLayers(
  layers: readonly Layer[],
  includeHidden = false,
): { layer: Layer; source: string }[] {
  return layers.flatMap((layer) => {
    const source = !includeHidden && layer.hidden ? undefined : pineSource(layer)
    return source !== undefined && declaresStrategy(source) ? [{ layer, source }] : []
  })
}

type Waiting = Pick<
  StrategyRun,
  'key' | 'origin' | 'chartId' | 'layerId' | 'symbol' | 'symbolName' | 'title' | 'titleMessage'
>
/** K 线还没取到（error 是没取成的原因）。同一个品种、周期只是换了区间：旧报告留着，标成在重算。 */
export function publishWaiting(items: readonly Waiting[], slot: string, error: string | null) {
  for (const item of items) {
    const kept = strategyRun(item.key)
    if (error === null && kept?.span?.slot === slot) {
      if (!kept.updating) publishStrategyRun({ ...kept, updating: true })
      continue
    }
    publishStrategyRun({
      ...item,
      initialCapital: 0,
      signals: [],
      times: [],
      calendar: 'weekdays',
      status: error === null ? { kind: 'running' } : { kind: 'error', message: error },
    })
  }
}

const mergedBacktests = (count: number) => t`合并了 ${count} 笔回测成交`

export function backtestArrow(
  id: string,
  time: number,
  entry: boolean,
  colors: { up: string; down: string },
  tooltip: string,
): SeriesMarker {
  return {
    id,
    time,
    position: entry ? 'belowBar' : 'aboveBar',
    shape: entry ? 'arrowUp' : 'arrowDown',
    color: entry ? colors.up : colors.down,
    compact: mergedBacktests,
    hollow: true,
    size: 1.25,
    tooltip,
  }
}

const closedBy = (trade: BacktestTrade, until: number) =>
  !trade.open && trade.exitTime !== null && trade.exitTime <= until

function markerClusters(trades: readonly BacktestTrade[], until: number) {
  if (trades.length <= CLUSTER_THRESHOLD) return null
  let count = 0
  let first = Infinity
  let last = -Infinity
  for (const trade of trades) {
    // tradesUntil 会保留未来的交易作为序号占位，不能用它们计算阈值和分段范围。
    if (!closedBy(trade, until)) continue
    count++
    first = Math.min(first, trade.entryBar)
    last = Math.max(last, trade.exitBar ?? trade.entryBar)
  }
  if (count <= CLUSTER_THRESHOLD) return null
  // 每段至多一块开仓、一块平仓，合计不超过阈值。按柱分段，休市时间不占宽度。
  const span = Math.ceil((last - first + 1) / (CLUSTER_THRESHOLD / 2))
  return { first, span, groups: new Map<number, { index: number; count: number }>() }
}

/** 一份结果的回测成交 → 序列标记（id 是 `strategy:<图层>:<第几笔回测成交>`）。 */
export function strategyMarkers(
  layerId: string,
  fills: BacktestResult['fills'],
  trades: readonly BacktestTrade[],
  colors: { up: string; down: string },
  until = Number.POSITIVE_INFINITY,
  style: MarkerStyle = 'arrow',
): SeriesMarker[] {
  const markers: SeriesMarker[] = []
  const clusters = markerClusters(trades, until)
  for (const [index, fill] of fills.entries()) {
    if (fill.time > until) continue
    const trade = trades[fill.trade]
    const entry = fill.role === 'entry'
    const closed = trade && closedBy(trade, until)
    if (clusters && closed) {
      const bucket = Math.floor((fill.bar - clusters.first) / clusters.span)
      const key = bucket * 2 + Number(entry)
      const group = clusters.groups.get(key)
      if (group) group.count++
      else clusters.groups.set(key, { index, count: 1 })
      continue
    }
    const direction = entry ? (fill.side === 'buy' ? t`开多` : t`开空`) : fill.side === 'sell' ? t`平多` : t`平空`
    const pnl =
      trade && (trade.open || closed)
        ? `${trade.open ? t`浮动盈亏` : t`净盈亏`} ${trade.pnl > 0 ? '+' : ''}${Number(trade.pnl.toPrecision(7))}`
        : t`缺少盈亏`
    const tooltip = `${t`回测成交`} · ${direction}  ${Number(fill.qty.toPrecision(8))} @ ${fill.price}  ·  ${pnl}`
    const marker = backtestArrow(`strategy:${layerId}:${index}`, fill.time, entry, colors, tooltip)
    if (style !== 'arrow') marker.shape = style === 'bubble' ? 'circle' : 'square'
    markers.push(marker)
  }
  if (clusters) {
    for (const { index, count } of clusters.groups.values()) {
      const fill = fills[index]!
      const entry = fill.role === 'entry'
      // 沿用段内首笔成交的命中键。计数块不能再交给图表 compact，否则会吞掉相邻块的笔数。
      markers.push({
        id: `strategy:${layerId}:${index}`,
        time: fill.time,
        position: entry ? 'belowBar' : 'aboveBar',
        shape: 'square',
        color: entry ? colors.up : colors.down,
        hollow: true,
        text: String(count),
        tooltip: `${entry ? t`开仓` : t`平仓`} · ${mergedBacktests(count)}`,
      })
    }
  }
  return markers
}

export function strategyTradeSelection(
  runs: readonly StrategyRun[],
  chartId: string,
  symbol: string | null,
  focus: TradeFocus | null,
) {
  const ready = runs.flatMap((run) =>
    run.chartId === chartId && run.symbol === symbol && run.status.kind === 'done' && run.status.result.trades.length
      ? [{ run, trades: run.status.result.trades }]
      : [],
  )
  const chosen =
    focus?.symbol === symbol
      ? ready.find(({ run }) => run.key === focus.runKey && run.configKey === focus.configKey)
      : undefined
  // 没点选时跟回测面板一样，默认显示最近加入的策略。重算后编号可能复用，不能只比编号。
  const current = chosen ?? ready.at(-1)
  if (!current) return null
  const index =
    chosen && focus
      ? chosen.trades.findIndex((trade) => trade.id === focus.trade.id && trade.entryTime === focus.trade.entryTime)
      : -1
  return { ...current, selected: index < 0 ? null : index }
}

/**
 * 回放走到哪儿：time 以前（含）的柱都走完了，成交算数；price 是现价。
 * 回测只按柱记成交，不知道是柱里的哪一刻，所以还在走的那根一笔都不算，等它走完。
 */
export type ReplayEdge = { time: number; price: number }

/** last 是图上最后一根的开盘时刻，openNow 是回放此刻所在那根的开盘时刻：两者相同就是最后一根还在走。 */
export const settledUntil = (last: number, openNow: number) => (openNow > last ? last : last - 1)

const exited = ({ exitTime, exitPrice }: BacktestTrade, edge: ReplayEdge) =>
  exitTime !== null && exitPrice !== null && exitTime <= edge.time

/**
 * 走到 edge 这一刻时每笔交易的样子：还没平的没有平仓价，数量、均价按这时已有的成交，盈亏是当时的浮动盈亏，
 * 已经付的手续费和资金费算在里面。序号跟原来的一样；edge 是 null 就是不在回放，原样给。
 */
export function tradesUntil(
  { trades, fills, funding }: BacktestResult,
  times: readonly number[],
  edge: ReplayEdge | null,
): readonly BacktestTrade[] {
  if (!edge) return trades
  const legs = new Map<number, { bought: number; cost: number; sold: number; got: number; paid: number }>()
  const leg = (index: number) => {
    const found = legs.get(index) ?? { bought: 0, cost: 0, sold: 0, got: 0, paid: 0 }
    legs.set(index, found)
    return found
  }
  for (const { time, trade, role, qty, price, commission } of fills) {
    if (time > edge.time) continue
    const sum = leg(trade)
    sum.paid += commission
    if (role === 'entry') {
      sum.bought += qty
      sum.cost += qty * price
    } else {
      sum.sold += qty
      sum.got += qty * price
    }
  }
  if (funding?.kind === 'ok')
    for (const { bar, trade, amount } of funding.charges) if (times[bar]! <= edge.time) leg(trade).paid -= amount
  return trades.map((trade, index) => {
    // 还没开的原样留着占住序号，画的时候按 edge 跳过。
    if (trade.entryTime > edge.time || exited(trade, edge)) return trade
    const { bought, cost, sold, got, paid } = leg(index)
    const pnl = (trade.side === 'long' ? 1 : -1) * (got + (bought - sold) * edge.price - cost) - paid
    return {
      ...trade,
      open: true,
      exitBar: null,
      exitTime: null,
      exitPrice: null,
      exitSignal: null,
      ...(bought > 0 ? { quantity: bought, entryPrice: cost / bought } : {}),
      pnl,
    }
  })
}

export function strategyTradeLinks(
  trades: readonly BacktestTrade[],
  selected: number | null,
  edge = Number.POSITIVE_INFINITY,
): TradeLink[] {
  const trade = selected === null ? undefined : trades[selected]
  if (!trade || trade.open || trade.exitTime === null || trade.exitPrice === null || trade.exitTime > edge) return []
  return [
    {
      id: `strategy:${trade.id}`,
      fromTime: trade.entryTime,
      fromPrice: trade.entryPrice,
      toTime: trade.exitTime,
      toPrice: trade.exitPrice,
      profit: trade.pnl >= 0,
    },
  ]
}
