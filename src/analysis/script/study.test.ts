// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript, type ScriptDefinition } from './definition'
import { AO_DOWN, AO_SCRIPT, AO_UP, BOLLINGER_SCRIPT, RSI_SCRIPT } from './golden-scripts'
import { inputValues, studyInputs, toOutput } from './study'

const parsed = (script: object): ScriptDefinition => {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  return check.definition
}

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
    const output = toOutput(definition, [new Float64Array([1]), new Float64Array([2])], {
      outputs: ['#aaaaaa', '#bbbbbb'],
    })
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

describe('旧声明的翻译不变', () => {
  it('只用旧画法的声明：输出与扩词之前逐字段相同（没有多出的字段）', () => {
    const output = toOutput(definition, [new Float64Array([1, Number.NaN, 3]), new Float64Array([Number.NaN, 9, 2])])
    expect(output).toStrictEqual({
      plots: [{ key: 'o0', title: 'Line', kind: 'histogram', color: '#111111', values: [1, null, 3] }],
      bands: [],
      levels: [],
      levelBands: [],
      marks: {
        dots: [
          { index: 1, price: 9, color: '#222222', size: 7 },
          { index: 2, price: 2, color: '#222222', size: 7 },
        ],
      },
    })
    expect(studyInputs(definition).map((input) => input.key)).toEqual(['color_0', 'color_1'])
  })
})

describe('隐藏槽、填充、水平线与水平区间 → 引擎的输出', () => {
  const bollinger = parsed(BOLLINGER_SCRIPT)
  const rsi = parsed(RSI_SCRIPT)

  it('布林带：上下轨之间一条带，颜色按透明度合成 rgba', () => {
    const output = toOutput(bollinger, [
      new Float64Array([12, 13]),
      new Float64Array([10, 11]),
      new Float64Array([8, Number.NaN]),
    ])
    expect(output.plots.map((plot) => plot.key)).toEqual(['o0', 'o1', 'o2'])
    expect(output.bands).toEqual([{ upper: 'o0', lower: 'o2', color: 'rgba(41,98,255,0.15)' }])
    expect(output.plots[2].values).toEqual([8, null])
    expect(output.anchors).toBeUndefined()
  })

  it('none 槽不画、不进图例，被填充用到时进 anchors 当边', () => {
    const hidden = parsed({
      ...BOLLINGER_SCRIPT,
      outputs: [BOLLINGER_SCRIPT.outputs[0], { title: '隐', kind: 'none' }, { title: '没用到', kind: 'none' }],
      fills: [{ from: 0, to: 1, color: '#ff0000', opacity: 0.4 }],
    })
    const output = toOutput(hidden, [new Float64Array([5]), new Float64Array([3]), new Float64Array([1])])
    expect(output.plots.map((plot) => plot.key)).toEqual(['o0'])
    expect(output.anchors?.map((plot) => [plot.key, plot.values])).toEqual([['o1', [3]]])
    expect(output.bands).toEqual([{ upper: 'o0', lower: 'o1', color: 'rgba(255,0,0,0.4)' }])
    expect(studyInputs(hidden).map((input) => input.key)).toEqual(['length', 'mult', 'color_0', 'fill_0'])
  })

  it('RSI：水平线与水平区间的值取参数当前的值，改了参数就跟着动', () => {
    const column = [new Float64Array([50])]
    const byDefault = toOutput(rsi, column)
    expect(byDefault.levels).toEqual([
      { value: 30, color: '#787b86', dashed: true },
      { value: 70, color: '#787b86', dashed: true },
    ])
    expect(byDefault.levelBands).toEqual([{ from: 30, to: 70, color: 'rgba(126,87,194,0.1)' }])
    const moved = toOutput(rsi, column, {}, { upper: 80 })
    expect(moved.levels.map((level) => level.value)).toEqual([30, 80])
    expect(moved.levelBands[0]).toMatchObject({ from: 30, to: 80 })
  })

  it('样式页：填充 fill_k、水平线 level_k、水平区间 lband_k 各一个 color 参数，改了颜色就用新的', () => {
    const keys = (definition: ScriptDefinition) =>
      studyInputs(definition)
        .filter((input) => input.type === 'color')
        .map((input) => input.key)
    expect(keys(bollinger)).toEqual(['color_0', 'color_1', 'color_2', 'fill_0'])
    expect(keys(rsi)).toEqual(['color_0', 'level_0', 'level_1', 'lband_0'])
    const output = toOutput(rsi, [new Float64Array([50])], { levels: ['#ff0000', '#00ff00'], bands: ['#0000ff'] })
    expect(output.levels.map((level) => level.color)).toEqual(['#ff0000', '#00ff00'])
    expect(output.levelBands[0].color).toBe('rgba(0,0,255,0.1)')
    expect(
      toOutput(bollinger, [new Float64Array([2]), new Float64Array([1]), new Float64Array([0])], { fills: ['#00ff00'] })
        .bands[0].color,
    ).toBe('rgba(0,255,0,0.15)')
  })
})

describe('按根着色 → 每根的颜色', () => {
  const NaN_ = Number.NaN
  // 槽 1 是隐藏的调色板下标：0、1、NaN、5（越界）、1.4（取整是 1）、-1（越界）。
  const index = new Float64Array([0, 1, NaN_, 5, 1.4, -1])
  const value = new Float64Array([3, 4, 5, 6, 7, 8])
  const make = (kind: string) =>
    parsed({
      title: 't',
      outputs: [
        { title: 'X', kind, color: '#999999', color_by: 1, colors: ['#ff0000', '#00ff00'] },
        { title: '隐', kind: 'none' },
      ],
      source: 'x',
    })
  const expected = ['#ff0000', '#00ff00', '#999999', '#999999', '#00ff00', '#999999']

  it('line、step、histogram、columns、circles：Plot.colors 与调色板对得上，NaN 与越界用 color', () => {
    for (const kind of ['line', 'step', 'histogram', 'columns', 'circles']) {
      const output = toOutput(make(kind), [value, index])
      expect(output.plots[0].colors, kind).toEqual(expected)
      expect(output.plots[0].color).toBe('#999999')
      // 被读的 none 槽不画，也不进 anchors（没有填充用它）。
      expect(output.plots).toHaveLength(1)
      expect(output.anchors).toBeUndefined()
    }
  })

  it('marker：每个点的颜色取调色板', () => {
    const output = toOutput(make('marker'), [value, index])
    expect(output.marks?.dots?.map((dot) => dot.color)).toEqual(expected)
  })

  it('被读的槽可以是会画的槽（不只是 none）', () => {
    const lines = parsed({
      title: 't',
      outputs: [
        { title: 'A', kind: 'line', color: '#999999', color_by: 1, colors: ['#ff0000', '#00ff00'] },
        { title: 'B', kind: 'line', color: '#111111' },
      ],
      source: 'x',
    })
    const output = toOutput(lines, [new Float64Array([1, 2]), new Float64Array([1, 0])])
    expect(output.plots[0].colors).toEqual(['#00ff00', '#ff0000'])
    expect(output.plots[1].colors).toBeUndefined()
  })

  it('样式页：调色板每一色一个 color 参数 color_<i>_<j>，改了就用新颜色（输出自己的 color 与调色板互不相干）', () => {
    const definition = make('histogram')
    expect(studyInputs(definition).filter((input) => input.type === 'color')).toEqual([
      { key: 'color_0', label: 'X 的颜色', type: 'color', default: '#999999', legend: false },
      { key: 'color_0_0', label: 'X 调色板 1 的颜色', type: 'color', default: '#ff0000', legend: false },
      { key: 'color_0_1', label: 'X 调色板 2 的颜色', type: 'color', default: '#00ff00', legend: false },
    ])
    const output = toOutput(definition, [value, index], {
      palettes: [['#0000ff', '#00ff00'], []],
      outputs: ['#222222', '#808080'],
    })
    expect(output.plots[0].colors).toEqual(['#0000ff', '#00ff00', '#222222', '#222222', '#00ff00', '#222222'])
  })

  it('键不会混：16 个输出各 8 色，color_<i> 与 color_<i>_<j> 两两不同', () => {
    const outputs = Array.from({ length: 16 }, (_, at) => ({
      title: `o${at}`,
      kind: 'line',
      color: '#123456',
      color_by: (at + 1) % 16,
      colors: Array.from({ length: 8 }, () => '#654321'),
    }))
    const keys = studyInputs(parsed({ title: 't', outputs, source: 'x' })).map((input) => input.key)
    expect(keys).toHaveLength(16 + 16 * 8)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('AO 金样例：涨色在下标 1，跌色在下标 0', () => {
    const ao = parsed(AO_SCRIPT)
    const output = toOutput(ao, [new Float64Array([1, 2, 1]), new Float64Array([NaN_, 1, 0])])
    expect(output.plots[0].colors).toEqual([AO_UP, AO_UP, AO_DOWN])
    expect(output.plots).toHaveLength(1)
  })
})
