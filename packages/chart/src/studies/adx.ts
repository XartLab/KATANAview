// SPDX-License-Identifier: AGPL-3.0-only
import { rma } from './moving-averages'
import { DOWN, GREEN, int, line, n, out, PINK } from './study-kit'
import type { Series, StudyDef } from './types'

export const ADX: StudyDef = {
  id: 'adx',
  title: 'ADX · Average Directional Index',
  short: 'ADX',
  overlay: false,
  precision: 2,
  inputs: [int('length', 'DI length', 14), int('smoothing', 'ADX smoothing', 14)],
  compute: (bars, inputs) => {
    const length = n(inputs, 'length')
    const plusDm: number[] = []
    const minusDm: number[] = []
    const tr: number[] = []
    bars.forEach((bar, index) => {
      const previous = bars[index - 1]
      const up = previous ? bar.high - previous.high : 0
      const down = previous ? previous.low - bar.low : 0
      plusDm.push(up > down && up > 0 ? up : 0)
      minusDm.push(down > up && down > 0 ? down : 0)
      tr.push(
        previous
          ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
          : bar.high - bar.low,
      )
    })
    const atr = rma(tr, length)
    const plus = rma(plusDm, length).map((value, index) =>
      value === null || !atr[index] ? null : (100 * value) / atr[index]!,
    )
    const minus = rma(minusDm, length).map((value, index) =>
      value === null || !atr[index] ? null : (100 * value) / atr[index]!,
    )
    const dx = plus.map((value, index) =>
      value === null || minus[index] === null
        ? null
        : (100 * Math.abs(value - minus[index]!)) / Math.max(value + minus[index]!, 1e-12),
    )
    const firstDx = dx.findIndex((value) => value !== null)
    const adx: Series = new Array(bars.length).fill(null)
    if (firstDx >= 0)
      rma(
        dx.slice(firstDx).map((value) => value ?? 0),
        n(inputs, 'smoothing'),
      ).forEach((value, index) => {
        adx[firstDx + index] = value
      })
    return out([
      line('adx', 'ADX', adx, PINK, { width: 2 }),
      line('plus', '+DI', plus, GREEN),
      line('minus', '−DI', minus, DOWN),
    ])
  },
}
