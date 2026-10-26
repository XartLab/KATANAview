// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 绘图核心（drawings/）要的「图上坐标 ↔ 数据」桥，用可画层这一帧的 PrimitiveScope 实现。
// 照 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/runtime/coords.ts 改写，
// 取自 0291d9c（2026-10-22）：最后一根之后、第一根之前按中位 K 线间隔外推；落在两根之间的时间画在包含它的那根上。
// 绘图核心的时间是秒，引擎的 K 线时间是毫秒：只在这里换算。

import type { Coords, OHLC } from '../drawings/coords'
import type { Bar } from '../model/types'
import type { PrimitiveScope } from './primitive'

const ohlcCache = new WeakMap<readonly Bar[], OHLC[]>()

/** 引擎的 K 线换成绘图核心的 OHLC（秒）；同一个数组只换一次。 */
function ohlcOf(bars: readonly Bar[]): OHLC[] {
  let out = ohlcCache.get(bars)
  if (!out) {
    out = bars.map((bar) => ({
      time: bar.time / 1000,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
    }))
    ohlcCache.set(bars, out)
  }
  return out
}

/** 最近 50 根相邻 K 线间隔的中位数（秒），外推用；不够两根按一天。 */
function barInterval(raw: readonly OHLC[]): number {
  const deltas: number[] = []
  for (let i = Math.max(1, raw.length - 50); i < raw.length; i++) {
    const delta = raw[i].time - raw[i - 1].time
    if (delta > 0) deltas.push(delta)
  }
  if (deltas.length === 0) return 86400
  deltas.sort((a, b) => a - b)
  return deltas[Math.floor(deltas.length / 2)]
}

/** 时间（秒）落在第几根上：包含它的那根（开盘不晚于它的最后一根）；数据外按间隔外推（可以是小数）。 */
export function logicalOfTime(raw: readonly OHLC[], sec: number): number | null {
  const n = raw.length
  if (n === 0) return null
  const last = raw[n - 1].time
  if (sec >= last) return sec === last ? n - 1 : n - 1 + (sec - last) / barInterval(raw)
  if (sec < raw[0].time) return (sec - raw[0].time) / barInterval(raw)
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (raw[mid].time <= sec) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** 第 index 根的开盘时间（秒）；数据外按间隔外推。 */
function timeOfIndex(raw: readonly OHLC[], index: number): number | null {
  const n = raw.length
  if (n === 0) return null
  if (index >= 0 && index < n) return raw[index].time
  const interval = barInterval(raw)
  return index < 0 ? raw[0].time + index * interval : raw[n - 1].time + (index - (n - 1)) * interval
}

const finite = (value: number) => (Number.isFinite(value) ? value : null)

/** 主图第 index 根（scope.bars 的序号）上指标各条线的值：磁吸「吸附到指标」的候选，由宿主给。 */
export type IndicatorValues = (index: number) => readonly number[]

/** indicatorValues 省略时没有指标可吸（indicatorValuesAt 一律空）。 */
export function scopeCoords(scope: PrimitiveScope, timeZone: string, indicatorValues?: IndicatorValues): Coords {
  const raw = ohlcOf(scope.bars)
  return {
    priceToY: (price) => finite(scope.y(price)),
    yToPrice: (y) => finite(scope.priceAt(y)),
    isLog: () => scope.options.priceScale.mode === 'log',
    timeToX(time) {
      const logical = logicalOfTime(raw, time)
      return logical === null ? null : scope.x(logical)
    },
    // 点落在整根 K 线上（照 TradingView）：x 取最近那根的开盘时间。
    xToTime: (x) => timeOfIndex(raw, Math.round(scope.logicalAt(x))),
    barAt(time) {
      const logical = logicalOfTime(raw, time)
      if (logical === null) return null
      return raw[Math.max(0, Math.min(raw.length - 1, Math.round(logical)))]
    },
    timeToBarIndex(time) {
      const logical = logicalOfTime(raw, time)
      return logical === null ? null : Math.round(logical)
    },
    barIndexToTime: (index) => timeOfIndex(raw, index),
    bars: () => raw,
    visibleTimeRange() {
      const from = timeOfIndex(raw, scope.visible.from)
      const to = timeOfIndex(raw, scope.visible.to)
      return from === null || to === null ? null : { from, to }
    },
    // 时间对到它所在的那根；数据外（外推的未来、第一根之前）没有指标值。
    indicatorValuesAt(time) {
      if (!indicatorValues) return []
      const logical = logicalOfTime(raw, time)
      if (logical === null) return []
      const index = Math.round(logical)
      if (index < 0 || index >= raw.length) return []
      return indicatorValues(index).filter((value) => Number.isFinite(value))
    },
    pipSize: () => 10 ** -scope.precision,
    timeAxis: () => ({ height: 0, width: scope.width, fontSize: 11, fontFamily: scope.options.font }),
    timeInfo: () => ({ timeZone, intraday: barInterval(raw) < 86400 }),
  }
}
