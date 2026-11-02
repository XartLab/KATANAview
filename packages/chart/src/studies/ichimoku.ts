// SPDX-License-Identifier: AGPL-3.0-only
import { BLUE, cols, GREEN, int, line, n, out, PINK } from './study-kit'
import type { Series, StudyDef } from './types'

function highest(values: readonly number[], index: number, length: number) {
  let value = -Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) value = Math.max(value, values[k])
  return value
}
function lowest(values: readonly number[], index: number, length: number) {
  let value = Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) value = Math.min(value, values[k])
  return value
}
const donchianMid = (high: number[], low: number[], length: number): Series =>
  high.map((_, index) => (index < length - 1 ? null : (highest(high, index, length) + lowest(low, index, length)) / 2))

export const ICHIMOKU: StudyDef = {
  id: 'ichimoku',
  title: 'Ichimoku',
  short: 'Ichimoku',
  overlay: true,
  precision: null,
  inputs: [
    int('conversion', 'Conversion line', 9),
    int('base', 'Base line', 26),
    int('spanB', 'Leading span B', 52),
    int('displacement', 'Displacement', 26),
  ],
  compute: (bars, inputs) => {
    const { high, low, close } = cols(bars)
    const conversion = donchianMid(high, low, n(inputs, 'conversion'))
    const base = donchianMid(high, low, n(inputs, 'base'))
    const spanA = conversion.map((value, index) =>
      value === null || base[index] === null ? null : (value + base[index]!) / 2,
    )
    const spanB = donchianMid(high, low, n(inputs, 'spanB'))
    const shift = n(inputs, 'displacement') - 1
    return out(
      [
        line('conversion', 'Conversion line', conversion, BLUE),
        line('base', 'Base line', base, PINK),
        line('lagging', 'Lagging span', close, GREEN, { offset: -shift }),
        line('spanA', 'Leading span A', spanA, 'rgba(91,211,107,0.7)', { offset: shift }),
        line('spanB', 'Leading span B', spanB, 'rgba(255,90,90,0.7)', { offset: shift }),
      ],
      { bands: [{ upper: 'spanA', lower: 'spanB', color: 'rgba(181,132,26,0.10)' }] },
    )
  },
}
