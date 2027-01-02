// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Knob } from '../../analysis/pine/knobs'
import type { SweepCell } from '../../analysis/pine/protocol'

// 参数地形：两个参数各排一列数，每一格是拿那组参数在同一段行情上真跑一遍的净盈亏。海平面是保本。

export type Axis = { knob: Knob; values: number[] }
/** 还没算到是 undefined，算不出来是 null。 */
export type Cells = (SweepCell | null | undefined)[]

const SPAN = 26

/** 以现在的值为中间往两边排，现在的值一定在里面。 */
export function axisOf(knob: Knob): Axis {
  const { value, whole, min, max } = knob
  const size = Math.abs(value) || 1
  const raw = Math.max((size * 2.25) / SPAN, whole ? 1 : 0)
  const unit = 10 ** Math.floor(Math.log10(raw))
  const step = whole ? Math.round(raw) : ([1, 2, 5, 10].find((times) => times * unit >= raw * 0.99) ?? 10) * unit
  const least = Math.max(min, value > 0 ? (whole ? 1 : step) : -Infinity)
  const before = Math.max(0, Math.min(Math.floor((value - least) / step + 1e-9), Math.ceil(SPAN / 3)))
  const after = Math.max(0, Math.min(Math.floor((max - value) / step + 1e-9), SPAN - before))
  const values: number[] = []
  for (let index = -before; index <= after; index++)
    values.push(index === 0 ? value : Number((value + index * step).toPrecision(8)))
  return { knob, values }
}

/** 先隔八格、四格、两格算，再补齐：形状一开始就看得出来。同一批里离现在的参数近的先算。 */
export function sweepOrder(cols: number, rows: number, at: readonly [number, number]): number[] {
  const list: { index: number; batch: number; away: number }[] = []
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const across = Math.abs(col - at[0])
      const along = Math.abs(row - at[1])
      const batch = [8, 4, 2, 1].findIndex((stride) => across % stride === 0 && along % stride === 0)
      list.push({ index: row * cols + col, batch, away: across + along })
    }
  return list.sort((a, b) => a.batch - b.batch || a.away - b.away || a.index - b.index).map(({ index }) => index)
}

/** 有成交的才算一块地：一笔没做的净盈亏是零，画成山会像赚钱的地方。 */
export const standsOn = (cell: Cells[number]): cell is SweepCell => !!cell && cell.trades > 0

/** 已经算完，但一笔没成交或跑不出的空地（区别于还没算到的 undefined）。 */
export const isEmptyCell = (cell: Cells[number]): boolean => cell === null || (cell !== undefined && cell.trades === 0)

/**
 * 地形高度：有成交的格用真实净盈亏；还没算到的格（undefined）先照最近有成交的格过渡，
 * 已经算完却一笔没成交或跑不出的空格给 NaN，画成塌陷空地，不冒充高原。
 */
export function heightsOf(cells: Cells, cols: number, rows: number): Float64Array {
  const heights = new Float64Array(cols * rows)
  const seen = new Uint8Array(cols * rows)
  let wave: number[] = []
  for (let index = 0; index < heights.length; index++) {
    const cell = cells[index]
    if (standsOn(cell)) {
      heights[index] = cell.net
      seen[index] = 1
      wave.push(index)
    } else if (isEmptyCell(cell)) {
      heights[index] = Number.NaN
      seen[index] = 1
    }
  }
  while (wave.length > 0) {
    const next: number[] = []
    for (const index of wave) {
      const col = index % cols
      for (const near of [col > 0 ? index - 1 : -1, col < cols - 1 ? index + 1 : -1, index - cols, index + cols]) {
        if (near < 0 || near >= heights.length || seen[near]) continue
        seen[near] = 1
        heights[near] = heights[index]!
        next.push(near)
      }
    }
    wave = next
  }
  return heights
}

/** 给着色器插值盈亏符号用的最近有成交值：防止盈利山崖贴着 0 笔空地时被插出一条假的保本线。 */
export function fillNetsOf(cells: Cells, cols: number, rows: number): Float64Array {
  const nets = new Float64Array(cols * rows)
  const seen = new Uint8Array(cols * rows)
  let wave: number[] = []
  for (let index = 0; index < nets.length; index++) {
    const cell = cells[index]
    if (!standsOn(cell)) continue
    nets[index] = cell.net
    seen[index] = 1
    wave.push(index)
  }
  while (wave.length > 0) {
    const next: number[] = []
    for (const index of wave) {
      const col = index % cols
      for (const near of [col > 0 ? index - 1 : -1, col < cols - 1 ? index + 1 : -1, index - cols, index + cols]) {
        if (near < 0 || near >= nets.length || seen[near]) continue
        seen[near] = 1
        nets[near] = nets[index]!
        next.push(near)
      }
    }
    wave = next
  }
  return nets
}

/** 一格和它周围两格以内的平均。四周有没算出来的，或贴着边，就不评。 */
export function aroundOf(cells: Cells, cols: number, rows: number, index: number): number | null {
  const col = index % cols
  const row = Math.floor(index / cols)
  const reachCol = cols > 1 ? 2 : 0
  const reachRow = rows > 1 ? 2 : 0
  if (col < reachCol || col >= cols - reachCol || row < reachRow || row >= rows - reachRow) return null
  let sum = 0
  let count = 0
  for (let r = row - reachRow; r <= row + reachRow; r++)
    for (let c = col - reachCol; c <= col + reachCol; c++) {
      const cell = cells[r * cols + c]
      if (!cell) return null
      sum += cell.net
      count++
    }
  return sum / count
}

/** 最高的一格，和最稳的一格（连同四周平均最高）。一笔没做的不算。 */
export function peaksOf(cells: Cells, cols: number, rows: number): { top: number | null; steady: number | null } {
  let top: number | null = null
  let steady: number | null = null
  let most = -Infinity
  cells.forEach((cell, index) => {
    if (!standsOn(cell)) return
    if (top === null || cell.net > cells[top]!.net) top = index
    const around = aroundOf(cells, cols, rows, index)
    if (around === null || around <= most) return
    most = around
    steady = index
  })
  return { top, steady }
}

/** 一个值落在轴上第几格，中间的给小数，出界的停在边上。 */
export function spotOf({ values }: Axis, value: number): number {
  if (values.length < 2) return 0
  const at = (value - values[0]!) / (values[1]! - values[0]!)
  return Math.min(values.length - 1, Math.max(0, at))
}

/** 行情的指纹：复权会整段改价，根数和头尾时间都不变。 */
export function barsId(bars: readonly Bar[]): string {
  let sum = 0
  for (const { open, high, low, close, volume } of bars)
    sum = (sum * 31 + open + high * 3 + low * 5 + close * 7 + volume) % 1e9
  return `${bars.length}:${bars[0]?.time}:${bars.at(-1)?.time}:${sum}`
}

/** 现在这组数在不在轴上；手改过的值可能落在两格中间。 */
export const holds = (axes: readonly (Axis | null)[], knobs: readonly Knob[]): boolean =>
  axes.every((axis, slot) => !axis || !knobs[slot] || axis.values.includes(knobs[slot].value))

/** 取整片网格的前半段或后半段切面；没切分时返回 null 槽。 */
export function sliceCellsOf(cells: Cells, half: 'first' | 'second'): Cells {
  return cells.map((cell) => {
    if (cell === undefined) return undefined
    if (cell === null) return null
    return cell[half] ?? null
  })
}

/** 在两套同尺寸网格之间线性混合盈亏与笔数（mix ∈ [0, 1]）。 */
export function blendCellsOf(from: Cells, to: Cells, mix: number): Cells {
  const t = Math.min(1, Math.max(0, mix))
  if (t <= 0) return from
  if (t >= 1) return to
  return from.map((a, index) => {
    const b = to[index]
    if (a === undefined && b === undefined) return undefined
    if (!a && !b) return null
    const aNet = a?.net ?? 0
    const bNet = b?.net ?? 0
    const aDd = a?.drawdown ?? 0
    const bDd = b?.drawdown ?? 0
    const aTrades = a?.trades ?? 0
    const bTrades = b?.trades ?? 0
    const trades = aTrades > 0 || bTrades > 0 ? Math.max(1, Math.round(aTrades + (bTrades - aTrades) * t)) : 0
    return {
      net: aNet + (bNet - aNet) * t,
      drawdown: aDd + (bDd - aDd) * t,
      trades,
    }
  })
}

/** 时间刻度尺位置 pos ∈ [-100, 100]：0 看整段，往左到 -100 看前半段，往右到 +100 看后半段。 */
export function windowCellsOf(full: Cells, first: Cells, second: Cells, pos: number): Cells {
  const clamped = Math.min(100, Math.max(-100, pos))
  if (clamped === 0) return full
  if (clamped < 0) return blendCellsOf(full, first, -clamped / 100)
  return blendCellsOf(full, second, clamped / 100)
}
