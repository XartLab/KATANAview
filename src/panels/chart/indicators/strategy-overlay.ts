// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, SeriesMarker, TradeLink } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { parseScript, SCRIPT_REF, signalName, type ScriptDefinition } from '../../../analysis/script/definition'
import { declaresStrategy } from '../../../analysis/pine/declaration'
import type { BacktestResult, BacktestTrade } from '../../../connections/sources/research'
import { parseFrame } from '@katanaview/market/frames'
import type { Layer } from '../../kit/types'
import { publishStrategyRun, strategyRun, type StrategyRun } from '../../kit/order/strategy-runs'
import type { TradeFocus } from '../../kit/order/trade-focus'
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

/** 图表周期的粗细：周、月（及更粗）没有日频收益；日线是 daily；其余（分钟、小时、非时间柱）按日内。 */
export function intervalCadence(timeFrame: string | null): 'intraday' | 'daily' | 'coarse' {
  const frame = timeFrame === null ? null : parseFrame(timeFrame)
  if (!frame) return 'intraday'
  return frame.unit === 'W' || frame.unit === 'MN' ? 'coarse' : frame.unit === 'D' ? 'daily' : 'intraday'
}

/** 没隐藏、声明里写了 strategy 的脚本图层。 */
export function strategyLayers(layers: readonly Layer[]): StrategyLayer[] {
  return layers.flatMap((layer) => {
    if (layer.ref !== SCRIPT_REF || layer.hidden || !layer.script) return []
    const check = parseScript(layer.script)
    return check.ok && check.definition.strategy
      ? [{ layer, definition: check.definition as StrategyLayer['definition'] }]
      : []
  })
}

/** 没隐藏、声明里写了 strategy() 的 Pine 图层。 */
export function pineStrategyLayers(layers: readonly Layer[]): { layer: Layer; source: string }[] {
  return layers.flatMap((layer) => {
    const source = layer.hidden ? undefined : pineSource(layer)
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
      status: error === null ? { kind: 'running' } : { kind: 'error', message: error },
    })
  }
}

/** 一份结果的成交 → 序列标记（id 是 `strategy:<图层>:<第几笔成交>`）。 */
export function strategyMarkers(
  layerId: string,
  definition: { title: string; strategy: { signals: readonly string[] } },
  result: BacktestResult,
  colors: { buy: string; sell: string },
  words: { buy: string; sell: string; exit: string },
): SeriesMarker[] {
  return result.fills.map((fill, index) => {
    const trade = result.trades[fill.trade]
    const buy = fill.side === 'buy'
    // 进场写进场的信号名；出场写平这笔的信号名，反手或全平写「平仓」。
    const signal =
      fill.role === 'entry'
        ? signalName(definition.strategy, trade?.signal ?? 0)
        : trade && trade.exitSignal !== null
          ? signalName(definition.strategy, trade.exitSignal)
          : words.exit
    return {
      id: `strategy:${layerId}:${index}`,
      time: fill.time,
      position: buy ? 'belowBar' : 'aboveBar',
      shape: buy ? 'arrowUp' : 'arrowDown',
      color: buy ? colors.buy : colors.sell,
      text: signal,
      tooltip: `${definition.title} · ${signal} · ${buy ? words.buy : words.sell} ${fill.qty} @ ${fill.price}`,
    }
  })
}

// 图上的成交标记有两路来源（本机服务跑的脚本策略、Worker 里跑的 Pine 策略），引擎的 setSeriesMarkers 是整份替换：
// 各路把自己的标记交到这里，合起来一次设。
const owned = new WeakMap<ChartApi, Map<string, SeriesMarker[]>>()
const visible = new WeakSet<ChartApi>()
/** 画到哪一刻为止：回放时图只走到一半，后面的成交不能提前露出来。 */
const edges = new WeakMap<ChartApi, number>()
export function setStrategyMarkers(api: ChartApi, owner: 'script' | 'pine', markers: SeriesMarker[]) {
  const map = owned.get(api) ?? new Map<string, SeriesMarker[]>()
  owned.set(api, map)
  map.set(owner, markers)
  if (visible.has(api)) drawStrategyMarkers(api)
}

function drawStrategyMarkers(api: ChartApi) {
  const edge = edges.get(api) ?? Number.POSITIVE_INFINITY
  api.setSeriesMarkers([...(owned.get(api)?.values() ?? [])].flat().filter((marker) => marker.time <= edge))
}

// 切换视图不触发重算。两路异步结果继续更新缓存，只有标记视图写入图表。
export function showStrategyMarkers(api: ChartApi, edge = Number.POSITIVE_INFINITY) {
  visible.add(api)
  edges.set(api, edge)
  drawStrategyMarkers(api)
  return () => {
    visible.delete(api)
    api.setSeriesMarkers([])
  }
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

/** 回放走到的最后一根：开盘时刻，和走到这时的现价、最高、最低。 */
export type ReplayEdge = { time: number; price: number; high: number; low: number }

/** 这笔到这时平了没有。最后一根可能还在走：盘中的止损止盈看价格碰到没有，按收盘平的等这根走完。 */
function exited({ side, exitTime, exitPrice, exitReason, exitTrigger }: BacktestTrade, edge: ReplayEdge): boolean {
  if (exitTime === null || exitPrice === null || exitTime > edge.time) return false
  // 按信号平的在开盘成交，这根一开就平了。
  if (exitTime < edge.time || exitReason === 'signal') return true
  if (exitReason === 'max-hold' || exitReason === 'ruined') return false
  if (exitReason && exitTrigger != null)
    return (exitReason === 'stop-loss') === (side === 'long') ? edge.low <= exitTrigger : edge.high >= exitTrigger
  // Pine 不写原因。
  return edge.low <= exitPrice && exitPrice <= edge.high
}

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
    // 平仓那根还没走到平仓价，那笔成交也不算。
    if (time > edge.time || (role === 'exit' && time === trades[trade]?.exitTime && !exited(trades[trade], edge)))
      continue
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
    // 还没开的画的时候会跳过。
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
  view: 'price' | 'links',
  edge = Number.POSITIVE_INFINITY,
): TradeLink[] {
  const chosen = selected === null ? undefined : trades[selected]
  if (view === 'price' && !chosen) return []
  const links: TradeLink[] = []
  for (const trade of view === 'price' && chosen ? [chosen] : trades) {
    if (trade.open || trade.exitTime === null || trade.exitPrice === null || trade.exitTime > edge) continue
    const link: TradeLink = {
      id: `strategy:${trade.id}`,
      fromTime: trade.entryTime,
      fromPrice: trade.entryPrice,
      toTime: trade.exitTime,
      toPrice: trade.exitPrice,
      profit: trade.pnl >= 0,
    }
    if (trade === chosen) {
      link.focus = {
        title: trade.side === 'long' ? t`多` : t`空`,
        body: trade.pnl.toLocaleString('zh-CN', { signDisplay: 'exceptZero', maximumFractionDigits: 6 }),
        exit: trade.side === 'long' ? 'sell' : 'buy',
      }
    }
    links.push(link)
  }
  return links
}
