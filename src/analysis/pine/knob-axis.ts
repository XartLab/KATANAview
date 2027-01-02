// SPDX-License-Identifier: AGPL-3.0-only
import type { Knob } from './knobs'

export type Axis = { knob: Knob; values: number[] }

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
