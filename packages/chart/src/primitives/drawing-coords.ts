// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 绘图核心（drawings/）要的「图上坐标 ↔ 数据」桥，用可画层这一帧的 PrimitiveScope 实现。
// 照 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/runtime/coords.ts 改写，
// 取自 0291d9c（2026-10-22）：最后一根之后、第一根之前按中位 K 线间隔外推；落在两根之间的时间画在包含它的那根上。
// 绘图核心的时间是秒，引擎的 K 线时间是毫秒：只在这里换算。

import type { Coords, OHLC } from '../drawings/coords'
import type { Bar } from '../model/types'
import type { PrimitiveScope } from './primitive'

const toOhlc = (bar: Bar): OHLC => ({
  time: bar.time / 1000,
  open: bar.open,
  high: bar.high,
  low: bar.low,
  close: bar.close,
  volume: bar.volume,
})
const sameBar = (ohlc: OHLC, bar: Bar) =>
  ohlc.time === bar.time / 1000 &&
  ohlc.open === bar.open &&
  ohlc.high === bar.high &&
  ohlc.low === bar.low &&
  ohlc.close === bar.close &&
  ohlc.volume === bar.volume

const ohlcCache = new WeakMap<readonly Bar[], OHLC[]>()

/**
 * 引擎的 K 线换成绘图核心的 OHLC（秒）。实时更新是原地改 K 线数组（数组身份不变，#1407），所以不能只按数组认：
 * 每次先对一下最后一根，追加的补上、最后一根变了的换成新对象，每次 O(1)，不随总根数涨；根数变少、或最后一根的时间不对（换了数据）就整段重换。
 * 返回的数组身份不变，按它记缓存的地方（锚定 VWAP）要把最后一根的内容放进缓存键。
 */
function ohlcOf(bars: readonly Bar[]): OHLC[] {
  let out = ohlcCache.get(bars)
  if (
    out &&
    out.length <= bars.length &&
    (out.length === 0 || out[out.length - 1].time === bars[out.length - 1].time / 1000)
  ) {
    if (out.length > 0 && !sameBar(out[out.length - 1], bars[out.length - 1]))
      out[out.length - 1] = toOhlc(bars[out.length - 1])
    for (let index = out.length; index < bars.length; index++) out.push(toOhlc(bars[index]))
    return out
  }
  out = bars.map(toOhlc)
  ohlcCache.set(bars, out)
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

export function scopeCoords(scope: PrimitiveScope, timeZone: string): Coords {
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
    indicatorValuesAt(time) {
      const logical = logicalOfTime(raw, time)
      return logical === null ? [] : scope.overlayValues(Math.round(logical))
    },
    pipSize: () => 10 ** -scope.precision,
    timeAxis: () => ({ height: 0, width: scope.width, fontSize: 11, fontFamily: scope.options.font }),
    timeInfo: () => ({ timeZone, intraday: barInterval(raw) < 86400 }),
  }
}
