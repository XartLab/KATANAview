// SPDX-License-Identifier: AGPL-3.0-only
// 画线落在哪：锚点对着哪根 K 线、线过锚点往哪边延长、平行通道的另一条边在哪、对数轴怎么换。
// 图上画、点中、本机服务判提醒（#1991）都从这里算，不许各写一份：以前服务自己写的那份在对数通道和换周期时算出过另一个价。
// 图上的像素坐标是「第几根 × 换过刻度的价」的线性变换，所以同一段算法两边都能用：图喂像素，服务喂根数与刻度值。

import { PARALLEL_CHANNEL_LEVEL_DEFAULTS } from './parallel-channel-defaults'
import type { Drawing, DrawingStyle } from './types'

type Point = { x: number; y: number }

// ---- 时刻 → 第几根 ----

/** 最近 50 根相邻 K 线间隔的中位数，外推用；不够两根是 day（一天，单位跟着时刻走）。 */
export function barSpacing(count: number, timeAt: (index: number) => number, day: number): number {
  const deltas: number[] = []
  for (let i = Math.max(1, count - 50); i < count; i++) {
    const delta = timeAt(i) - timeAt(i - 1)
    if (delta > 0) deltas.push(delta)
  }
  if (deltas.length === 0) return day
  deltas.sort((a, b) => a - b)
  return deltas[Math.floor(deltas.length / 2)]!
}

/** 时刻落在第几根上：包含它的那根（开盘不晚于它的最后一根）；数据外按间隔外推（可以是小数）。 */
export function logicalAt(
  count: number,
  timeAt: (index: number) => number,
  time: number,
  spacing: () => number,
): number | null {
  if (count === 0) return null
  const last = timeAt(count - 1)
  if (time >= last) return time === last ? count - 1 : count - 1 + (time - last) / spacing()
  const first = timeAt(0)
  if (time < first) return (time - first) / spacing()
  let lo = 0
  let hi = count - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (timeAt(mid) <= time) lo = mid
    else hi = mid - 1
  }
  return lo
}

// ---- 对数轴 ----

/** 对数轴上不画零和负价：最小按它算。 */
const TINY = 1e-12
export const toLog = (price: number): number => Math.log10(Math.max(price, TINY))
export const fromLog = (value: number): number => 10 ** value

// ---- 延长、平行 ----

/** 线过第一点、过第二点以后还画不画。没设过的按种类：射线过第二点，延长线两头都过。 */
export const lineExtends = (kind: Drawing['kind'], style: DrawingStyle): [start: boolean, end: boolean] => [
  style.extendLeft ?? kind === 'extended-line',
  style.extendRight ?? (kind === 'ray' || kind === 'extended-line'),
]

/** 平行通道第二条线离第一条（过 a、b）多远：在 c 的那一根上量。 */
export function channelOffset([a, b, c]: readonly Point[]): number {
  const t = b!.x - a!.x === 0 ? 0 : (c!.x - a!.x) / (b!.x - a!.x)
  return c!.y - (a!.y + (b!.y - a!.y) * t)
}

/** 平行通道第 coeff 档的那条线。 */
export const channelEdge = (a: Point, b: Point, offset: number, coeff: number): [Point, Point] => [
  { x: a.x, y: a.y + offset * coeff },
  { x: b.x, y: b.y + offset * coeff },
]

// ---- 一条线（一条通道）在每一根上的价 ----

/**
 * 能在每一根上算出价的画线：level 水平线；line 过两点；channel 平行通道（coeffs 是最外面两档，只剩一档时只有一条线）；box 矩形。
 * points 的时刻是毫秒。extend 是过第一点、过第二点延不延长；level 与 box 是往左、往右。
 */
export type LineShape = {
  shape: 'level' | 'line' | 'channel' | 'box'
  points: { time: number; price: number }[]
  extend: [start: boolean, end: boolean]
  coeffs: number[]
}

/** 这个画线能不能在每一根上算出价；不能（文字、斐波那契一类没有唯一的价）是 null。 */
export function lineShapeOf({ kind, points, style }: Pick<Drawing, 'kind' | 'points' | 'style'>): LineShape | null {
  const at = points.map(({ time, price }) => ({ time: Number(time) * 1000, price }))
  const make = (shape: LineShape['shape'], count: number, extend: LineShape['extend'], coeffs: number[] = []) =>
    at.length < count ? null : { shape, points: at.slice(0, count), extend, coeffs }
  switch (kind) {
    case 'horizontal-line':
    case 'cross-line':
      return make('level', 1, [true, true])
    case 'horizontal-ray':
      return make('level', 1, [false, true])
    case 'trend-line':
    case 'arrow':
    case 'info-line':
    case 'trend-angle':
    case 'ray':
    case 'extended-line':
      return make('line', 2, lineExtends(kind, style))
    case 'parallel-channel': {
      const shown = (style.levels ?? PARALLEL_CHANNEL_LEVEL_DEFAULTS).filter((l) => l.visible).map((l) => l.coeff)
      const coeffs = [...new Set([Math.min(...shown), Math.max(...shown)])]
      return shown.length === 0 ? null : make('channel', 3, lineExtends(kind, style), coeffs)
    }
    case 'rectangle':
      return make('box', 2, lineExtends(kind, style))
    default:
      return null
  }
}

export type LinePrices = {
  /** 每根上的价；没画到的根是 null。 */
  lower: (number | null)[]
  upper?: (number | null)[]
  /** 最后一根已经在线的右头之外：往后都没有价了。 */
  ended: boolean
}

/** 画线在每一根上的价。times 是 K 线的开盘时刻（毫秒，升序），log 是图用对数轴。 */
export function linePrices(line: LineShape, times: readonly number[], log: boolean): LinePrices {
  const count = times.length
  const timeAt = (index: number) => times[index]!
  let gap: number | null = null
  const spacing = () => (gap ??= barSpacing(count, timeAt, 86_400_000))
  const [a, b, c] = line.points.map(({ time, price }): Point => ({
    x: logicalAt(count, timeAt, time, spacing) ?? 0,
    y: log ? toLog(price) : price,
  }))
  const back = (value: number) => (log ? fromLog(value) : value)
  const [start, end] = line.extend

  let from: number
  let to: number
  let edges: (readonly [Point, Point])[]
  if (line.shape === 'level' || line.shape === 'box') {
    const other = b ?? a!
    from = start ? -Infinity : Math.min(a!.x, other.x)
    to = end || line.shape === 'level' ? Infinity : Math.max(a!.x, other.x)
    edges = line.shape === 'level' ? [[a!, a!]] : [a!, b!].map((point) => [point, point] as const)
  } else {
    // 过第一点那头在屏幕上是左还是右，看两点的先后。
    const forward = a!.x <= b!.x
    from = (forward ? start : end) ? -Infinity : Math.min(a!.x, b!.x)
    to = (forward ? end : start) ? Infinity : Math.max(a!.x, b!.x)
    const offset = line.shape === 'channel' ? channelOffset([a!, b!, c!]) : 0
    edges = (line.shape === 'channel' ? line.coeffs : [0]).map((coeff) => channelEdge(a!, b!, offset, coeff))
  }
  const priced = edges.map(([p, q]) =>
    times.map((_time, x): number | null => {
      if (x < from || x > to) return null
      // 两点落进同一根（切到大周期）：图上是一条竖线，没有价。
      if (p !== q && p.x === q.x) return null
      const value = back(p === q ? p.y : p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x))
      return Number.isFinite(value) ? value : null
    }),
  )
  const ended = count > 0 && count - 1 > to
  const [one, two] = priced
  if (!two) return { lower: one!, ended }
  const pick = (choose: (x: number, y: number) => number) =>
    one!.map((value, i) => (value === null || two[i] === null ? null : choose(value, two[i]!)))
  return { lower: pick(Math.min), upper: pick(Math.max), ended }
}
