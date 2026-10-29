// SPDX-License-Identifier: AGPL-3.0-only
import { source } from './moving-averages'
import { align, BLUE, float, int, line, n, ORANGE, out, src, ta } from './study-kit'
import type { Series, Source, StudyDef } from './types'

export const BOLLINGER: StudyDef = {
  id: 'bollinger',
  title: '布林带',
  short: 'BB',
  overlay: true,
  precision: null,
  inputs: [int('length', '长度', 20), float('mult', '标准差倍数', 2, 0.1, 10, 0.1), src()],
  compute: (bars, inputs) => {
    const length = bars.length
    let lower: Series = new Array(length).fill(null)
    let middle = lower
    let upper = lower
    try {
      const [l, m, u] = ta.bbands(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'mult'))
      lower = align(l, length)
      middle = align(m, length)
      upper = align(u, length)
    } catch {
      /* 数据不够一个周期 */
    }
    return out(
      [line('upper', '上轨', upper, BLUE), line('basis', '中轨', middle, ORANGE), line('lower', '下轨', lower, BLUE)],
      { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(60,134,216,0.08)' }] },
    )
  },
}
