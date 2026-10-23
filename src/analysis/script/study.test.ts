// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { ScriptDefinition } from './definition'
import { toOutput } from './study'

const definition: ScriptDefinition = {
  title: 't',
  overlay: true,
  outputs: [
    { title: 'Line', kind: 'histogram', color: '#111111' },
    { title: 'Up', kind: 'marker', color: '#222222' },
  ],
  source: '',
}

describe('脚本输出 → 图表引擎的输出', () => {
  it('线类槽画成 Plot（NaN 是空）；marker 槽是值所在价格处的圆点', () => {
    const output = toOutput(definition, [
      new Float64Array([1, Number.NaN, 3]),
      new Float64Array([Number.NaN, 9, Number.NaN]),
    ])
    expect(output.plots).toEqual([
      { key: 'o0', title: 'Line', kind: 'histogram', color: '#111111', values: [1, null, 3] },
    ])
    expect(output.marks).toEqual({ dots: [{ index: 1, price: 9, color: '#222222', size: 7 }] })
  })
})
