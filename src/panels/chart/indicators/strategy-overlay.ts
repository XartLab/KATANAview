// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, SeriesMarker } from '@katanaview/chart'
import { parseScript, SCRIPT_REF, signalName, type ScriptDefinition } from '../../../analysis/script/definition'
import type { BacktestResult } from '../../../connections/sources/research'
import { parseFrame } from '@katanaview/market/frames'
import type { Layer } from '../../kit/types'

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

/**
 * 什么时候要重跑回测：K 线的根数、头尾时刻、头一根的开盘与最后一根的收盘，加上图上的复权方式（#3039）。
 * 只看根数与头尾时刻时，切复权（前复权改动早期的价、后复权改动后期的价）指纹不变，报告还是旧价算的；
 * 复权方式先变、K 线后到：先按新方式跑一遍（价还没换时结果相同），新 K 线到了头尾价变了再跑一遍。
 */
export const runFingerprint = (
  bars: readonly { time: number; open: number; close: number }[],
  adjust: 'none' | 'forward' | 'backward',
): string => {
  const first = bars[0]
  const last = bars[bars.length - 1]
  return !first || !last ? '0' : `${bars.length}:${first.time}:${last.time}:${first.open}:${last.close}:${adjust}`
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
export function setStrategyMarkers(api: ChartApi, owner: 'script' | 'pine', markers: SeriesMarker[]) {
  const map = owned.get(api) ?? new Map<string, SeriesMarker[]>()
  owned.set(api, map)
  map.set(owner, markers)
  api.setSeriesMarkers([...map.values()].flat())
}
