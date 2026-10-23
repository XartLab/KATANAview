// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { ScriptDefinition } from './definition'
import { inputValues, studyInputs, toOutput } from './study'

const definition: ScriptDefinition = {
  title: 't',
  overlay: true,
  outputs: [
    { title: 'Line', kind: 'histogram', color: '#111111' },
    { title: 'Up', kind: 'marker', color: '#222222' },
  ],
  inputs: [],
  source: '',
}

beforeAll(() => activateLocale('zh-CN'))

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

  it('换了颜色就用新颜色画', () => {
    const output = toOutput(definition, [new Float64Array([1]), new Float64Array([2])], ['#aaaaaa', '#bbbbbb'])
    expect(output.plots[0].color).toBe('#aaaaaa')
    expect(output.marks?.dots?.[0].color).toBe('#bbbbbb')
  })
})

describe('脚本参数 → 引擎参数与递给脚本的数', () => {
  const withInputs: ScriptDefinition = {
    ...definition,
    inputs: [
      { key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500, step: 1 },
      { key: 'fill', title: '填充', type: 'bool', default: true },
      { key: 'ma', title: '均线', type: 'enum', default: 'EMA', options: ['SMA', 'EMA'] },
    ],
  }

  it('声明的参数在前，每条输出一个颜色参数（不进图例）', () => {
    expect(studyInputs(withInputs).map((input) => [input.key, input.type])).toEqual([
      ['length', 'int'],
      ['fill', 'bool'],
      ['ma', 'enum'],
      ['color_0', 'color'],
      ['color_1', 'color'],
    ])
    expect(studyInputs(withInputs)[3]).toMatchObject({ label: 'Line 的颜色', default: '#111111', legend: false })
  })

  it('bool 是 1 或 0，enum 是选项的序号，没给的用默认', () => {
    expect([...inputValues(withInputs, { length: 50, fill: false, ma: 'SMA' })]).toEqual([50, 0, 0])
    expect([...inputValues(withInputs, {})]).toEqual([20, 1, 1])
  })
})
