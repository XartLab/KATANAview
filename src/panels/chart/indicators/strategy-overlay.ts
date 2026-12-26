// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, SeriesMarker, TradeLink } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { parseScript, SCRIPT_REF, signalName, type ScriptDefinition } from '../../../analysis/script/definition'
import type { BacktestResult, BacktestTrade } from '../../../connections/sources/research'
import { parseFrame } from '@katanaview/market/frames'
import type { Layer } from '../../kit/types'
import type { StrategyRun } from '../../kit/order/strategy-runs'
import type { TradeFocus } from '../../kit/order/trade-focus'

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

type RunBar = { time: number; open: number; high: number; low: number; close: number; volume: number }
/** 这次回测用的行情。图上的 K 线数组是活的，会接着长、最后一根会接着变，所以整段拷下来，根数、时间、价格都从同一份取。 */
export function barSnapshot<T extends RunBar>(live: readonly T[]) {
  const bars = live.map((bar) => ({ ...bar }))
  return {
    bars,
    times: bars.map((bar) => bar.time),
    prices: { firstOpen: bars[0]?.open ?? 0, closes: bars.map((bar) => bar.close) },
  }
}

/**
 * 什么时候要重跑回测：K 线的根数、头尾时刻、头一根的开盘与最后一根的收盘，最高、最低价和成交量（没收盘时开收不动也会变，止损止盈和能成交多少都看它们），加上图上的复权方式（#3039）。
 * 只看根数与头尾时刻时，切复权（前复权改动早期的价、后复权改动后期的价）指纹不变，报告还是旧价算的；
 * 复权方式先变、K 线后到：先按新方式跑一遍（价还没换时结果相同），新 K 线到了头尾价变了再跑一遍。
 */
export const runFingerprint = (bars: readonly RunBar[], adjust: 'none' | 'forward' | 'backward'): string => {
  const first = bars[0]
  const last = bars[bars.length - 1]
  return !first || !last
    ? '0'
    : [
        bars.length,
        first.time,
        first.open,
        last.time,
        last.open,
        last.high,
        last.low,
        last.close,
        last.volume,
        adjust,
      ].join(':')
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
export function setStrategyMarkers(api: ChartApi, owner: 'script' | 'pine', markers: SeriesMarker[]) {
  const map = owned.get(api) ?? new Map<string, SeriesMarker[]>()
  owned.set(api, map)
  map.set(owner, markers)
  if (visible.has(api)) api.setSeriesMarkers([...map.values()].flat())
}

// 切换视图不触发重算。两路异步结果继续更新缓存，只有标记视图写入图表。
export function showStrategyMarkers(api: ChartApi) {
  visible.add(api)
  api.setSeriesMarkers([...(owned.get(api)?.values() ?? [])].flat())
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

export function strategyTradeLinks(
  trades: readonly BacktestTrade[],
  selected: number | null,
  view: 'price' | 'links',
): TradeLink[] {
  const chosen = selected === null ? undefined : trades[selected]
  if (view === 'price' && !chosen) return []
  const links: TradeLink[] = []
  for (const trade of view === 'price' && chosen ? [chosen] : trades) {
    if (trade.open || trade.exitTime === null || trade.exitPrice === null) continue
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
