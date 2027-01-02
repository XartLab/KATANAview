// SPDX-License-Identifier: AGPL-3.0-only
import { standsOn, type Cells } from '../terrain-model'

/** 一把刻度尺：从哪到哪，几块钱一格。 */
export type Scale = { low: number; high: number; step: number }

const NICE = [1, 2, 2.5, 5, 10]

/** 一格取整数的钱，整段大约分成 parts 格。 */
export function stepOf(span: number, parts: number): number {
  const raw = Math.max(span, 1e-9) / parts
  const unit = 10 ** Math.floor(Math.log10(raw))
  return (NICE.find((times) => times * unit >= raw * 0.999) ?? 10) * unit
}

/** 山的高矮按这片地里最差到最好来画，赚亏另用颜色分；个别特别离谱的格子不把别处压平。 */
export function scaleOf(cells: Cells): Scale {
  const nets = cells.flatMap((cell) => (standsOn(cell) ? [cell.net] : [])).sort((a, b) => a - b)
  if (nets.length === 0) return { low: -1, high: 1, step: 0.5 }
  const at = (part: number) => nets[Math.round((nets.length - 1) * part)]!
  const low = at(0.12)
  const high = nets.at(-1)!
  const span = high - low || Math.abs(high) || 1
  return { low: high - span, high, step: stepOf(span, 12) }
}

export const reliefOf = (net: number, { low, high }: Scale) => Math.min(1, Math.max(0, (net - low) / (high - low || 1)))

/** 尺上的整数刻度，从低到高。 */
export function ticksOf({ low, high, step }: Scale): number[] {
  const list: number[] = []
  for (let value = Math.ceil(low / step); value <= Math.floor(high / step); value++) list.push(value * step)
  return list
}

/** 整段与前后两半段共用一把竖尺，拖动时高度可直接对比，不会自动放大掩盖落差。 */
export function sharedScaleOf(...grids: readonly Cells[]): Scale {
  return scaleOf(grids.flat())
}
