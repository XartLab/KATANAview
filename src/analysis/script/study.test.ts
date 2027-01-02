// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript, type ScriptDefinition } from './definition'
import {
  AO_DOWN,
  AO_SCRIPT,
  AO_UP,
  BOLLINGER_SCRIPT,
  ENGULFING_BEAR,
  ENGULFING_BULL,
  ENGULFING_SCRIPT,
  HEIKIN_ASHI_SCRIPT,
  PIVOT_HIGH,
  PIVOT_LOW,
  PIVOTS_SCRIPT,
  PAINT_ABOVE,
  PAINT_BELOW,
  PAINT_SCRIPT,
  RSI_SCRIPT,
  SESSION_ASIA,
  SESSION_LONDON,
  SESSION_NEW_YORK,
  SESSIONS_SCRIPT,
} from './golden-scripts'
import { RUN_TIMEOUT, runInWorker } from './client'
import type { FromScript, ToScript } from './protocol'
import { formatValue, inputValues, studyInputs, toOutput, withOpacity } from './study'

/** 去掉悬停与右键的挂点（id、tooltip、value），只比画法。 */
const drawn = (shapes: readonly object[] | undefined) =>
  shapes?.map((shape) => {
    const { id: _id, tooltip: _tooltip, value: _value, ...rest } = shape as Record<string, unknown>
    return rest
  })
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

describe('标记的形状、位置与文字 → 形状标注', () => {
  const NaN_ = Number.NaN
  const marker = (extra: object, top: object = {}) =>
    parsed({ title: 't', ...top, outputs: [{ title: 'M', kind: 'marker', color: '#abcdef', ...extra }], source: 'x' })
  const column = [new Float64Array([100, NaN_, 97123.456789, 0.0001234])]

  it('没写 shape、position、text：翻译结果与加词之前逐字段相同（同一个圆点，size 7），带 color_by 也一样', () => {
    const plain = toOutput(marker({}), column)
    expect(plain).toStrictEqual({
      plots: [],
      bands: [],
      levels: [],
      levelBands: [],
      marks: {
        dots: [
          { index: 0, price: 100, color: '#abcdef', size: 7 },
          { index: 2, price: 97123.456789, color: '#abcdef', size: 7 },
          { index: 3, price: 0.0001234, color: '#abcdef', size: 7 },
        ],
      },
    })
    const withHidden = parsed({
      title: 't',
      outputs: [
        { title: 'M', kind: 'marker', color: '#abcdef', color_by: 1, colors: ['#111111', '#222222'] },
        { title: 'H', kind: 'none' },
      ],
      source: 'x',
    })
    expect(toOutput(withHidden, [new Float64Array([5, 6]), new Float64Array([1, 0])]).marks).toStrictEqual({
      dots: [
        { index: 0, price: 5, color: '#222222', size: 7 },
        { index: 1, price: 6, color: '#111111', size: 7 },
      ],
    })
  })

  it('写了任一个就是形状标注：默认 circle、price，价格处用值当价格；没有值的根不画', () => {
    expect({ shapes: drawn(toOutput(marker({ shape: 'diamond' }), column).marks?.shapes) }).toStrictEqual({
      shapes: [
        { index: 0, position: 'price', price: 100, shape: 'diamond', color: '#abcdef' },
        { index: 2, position: 'price', price: 97123.456789, shape: 'diamond', color: '#abcdef' },
        { index: 3, position: 'price', price: 0.0001234, shape: 'diamond', color: '#abcdef' },
      ],
    })
    expect(drawn([toOutput(marker({ text: 'A' }), column).marks!.shapes![0]])?.[0]).toStrictEqual({
      index: 0,
      position: 'price',
      price: 100,
      shape: 'circle',
      color: '#abcdef',
      text: 'A',
    })
  })

  it('above、below：只看这一根有没有值，不带价格；值是 0 或负数照样画', () => {
    const output = toOutput(marker({ position: 'above', shape: 'triangle-down' }), [new Float64Array([0, NaN_, -3])])
    expect(drawn(output.marks?.shapes)).toStrictEqual([
      { index: 0, position: 'above', shape: 'triangle-down', color: '#abcdef' },
      { index: 2, position: 'above', shape: 'triangle-down', color: '#abcdef' },
    ])
    expect(output.marks?.dots).toBeUndefined()
    expect(toOutput(marker({ position: 'below' }), column).marks?.shapes?.map((shape) => shape.position)).toEqual([
      'below',
      'below',
      'below',
    ])
  })

  it('{value}：没写 precision 时最多 6 位有效数字、去掉末尾的 0', () => {
    const output = toOutput(marker({ position: 'above', shape: 'label', text: 'H {value}' }), column)
    expect(output.marks?.shapes?.map((shape) => shape.text)).toEqual(['H 100', 'H 97123.5', 'H 0.0001234'])
    expect(formatValue(0.0001234, {})).toBe('0.0001234')
    expect(formatValue(1.5, {})).toBe('1.5')
    expect(formatValue(1e-7, {})).toBe('0.0000001')
    expect(formatValue(-2.5, {})).toBe('-2.5')
  })

  it('{value}：写了 precision 就按这个小数位（0 到 8），文字里多个 {value} 都换，没有 {value} 原样', () => {
    const output = toOutput(
      marker({ position: 'above', shape: 'label', text: '{value}/{value}' }, { precision: 2 }),
      column,
    )
    expect(output.marks?.shapes?.map((shape) => shape.text)).toEqual([
      '100.00/100.00',
      '97123.46/97123.46',
      '0.00/0.00',
    ])
    expect(formatValue(1.5, { precision: 0 })).toBe('2')
    expect(formatValue(1 / 3, { precision: 8 })).toBe('0.33333333')
    expect(toOutput(marker({ text: 'Engulfing' }), column).marks?.shapes?.[0].text).toBe('Engulfing')
  })

  it('按根着色决定形状的颜色；文字颜色不另给（用引擎默认）', () => {
    const definition = parsed({
      title: 't',
      outputs: [
        {
          title: 'M',
          kind: 'marker',
          color: '#abcdef',
          shape: 'label',
          position: 'above',
          text: '{value}',
          color_by: 1,
          colors: ['#111111', '#222222'],
        },
        { title: 'H', kind: 'none' },
      ],
      source: 'x',
    })
    const shapes = toOutput(definition, [new Float64Array([5, 6, 7]), new Float64Array([1, 0, NaN_])]).marks?.shapes
    expect(shapes?.map((shape) => shape.color)).toEqual(['#222222', '#111111', '#abcdef'])
    expect(shapes?.every((shape) => !('textColor' in shape))).toBe(true)
  })

  it('样式页：形状标注的颜色仍是 color_<i> 参数，改了就用新的', () => {
    const definition = marker({ shape: 'square' })
    expect(toOutput(definition, column, { outputs: ['#00ff00'] }).marks?.shapes?.[0].color).toBe('#00ff00')
  })

  it('precision 进引擎的指标定义（图例的小数位）；没写是 null（跟价格精度）', async () => {
    const { scriptStudy } = await import('./study')
    expect(scriptStudy(JSON.stringify({ ...PIVOTS_SCRIPT, title: 'p' }))?.precision).toBe(2)
    expect(scriptStudy(JSON.stringify(RSI_SCRIPT))?.precision).toBeNull()
  })

  it('每个形状标注带悬停与右键的挂点：id 是槽号:根号（挪之前那一根），说明写脚本名、输出名与值，value 是挂告警的价', () => {
    const engulfing = toOutput(parsed(ENGULFING_SCRIPT), [new Float64Array([9.5, NaN_]), new Float64Array([NaN_, 12])])
    expect(engulfing.marks?.shapes?.map((shape) => [shape.id, shape.tooltip, shape.value])).toEqual([
      ['0:0', 'Engulfing · Bullish · 9.5', 9.5],
      ['1:1', 'Engulfing · Bearish · 12', 12],
    ])
  })

  it('吞没与枢轴金样例：颜色、位置、形状、文字', () => {
    const engulfing = toOutput(parsed(ENGULFING_SCRIPT), [new Float64Array([9, NaN_]), new Float64Array([NaN_, 12])])
    expect(drawn(engulfing.marks?.shapes)).toStrictEqual([
      { index: 0, position: 'below', shape: 'triangle-up', color: ENGULFING_BULL, text: 'Bull Engulfing' },
      { index: 1, position: 'above', shape: 'triangle-down', color: ENGULFING_BEAR, text: 'Bear Engulfing' },
    ])
    // 值写在确认的那一根（第 7、6 根），offset -5 把标签挪回枢轴那一根（第 2、1 根）。
    const pivots = toOutput(parsed(PIVOTS_SCRIPT), [
      new Float64Array([NaN_, NaN_, NaN_, NaN_, NaN_, NaN_, NaN_, 105.5]),
      new Float64Array([NaN_, NaN_, NaN_, NaN_, NaN_, NaN_, 95.125, NaN_]),
    ])
    expect(drawn(pivots.marks?.shapes)).toStrictEqual([
      { index: 2, position: 'above', shape: 'label', color: PIVOT_HIGH, text: '105.50' },
      { index: 1, position: 'below', shape: 'label', color: PIVOT_LOW, text: '95.13' },
    ])
  })
})

describe('输出平移 offset → 引擎', () => {
  const NaN_ = Number.NaN
  const make = (kind: string, offset?: number, extra: object = {}) =>
    parsed({
      title: 't',
      outputs: [
        { title: 'X', kind, color: '#999999', ...(offset === undefined ? {} : { offset }), ...extra },
        { title: '隐', kind: 'none' },
      ],
      source: 'x',
    })
  const columns = [new Float64Array([3, 4, NaN_, 6]), new Float64Array([0, 1, 0, 1])]

  it('线类：Plot 带 offset（往右为正），值不动；offset 是 0 或没写时不带这个字段', () => {
    for (const kind of ['line', 'step', 'histogram', 'columns', 'circles']) {
      const moved = toOutput(make(kind, -2), columns).plots[0]
      expect(moved, kind).toMatchObject({ kind, offset: -2, values: [3, 4, null, 6] })
      expect('offset' in toOutput(make(kind, 0), columns).plots[0], `${kind} 0`).toBe(false)
      expect(toOutput(make(kind, 0), columns), `${kind} 0`).toStrictEqual(toOutput(make(kind), columns))
    }
  })

  it('线类的 color_by：颜色列不动（引擎按 offset 把颜色跟着挪）', () => {
    const plot = toOutput(make('columns', 3, { color_by: 1, colors: ['#ff0000', '#00ff00'] }), columns).plots[0]
    expect(plot.offset).toBe(3)
    expect(plot.colors).toEqual(['#ff0000', '#00ff00', '#ff0000', '#00ff00'])
  })

  it('圆点：每根的序号加 offset，挪出 [0, 根数) 的丢掉；颜色取挪之前那一根的', () => {
    const colored = { color_by: 1, colors: ['#ff0000', '#00ff00'] }
    const dots = (offset: number) =>
      toOutput(make('marker', offset, colored), columns).marks?.dots?.map((dot) => [dot.index, dot.price, dot.color])
    expect(dots(-1)).toEqual([
      [0, 4, '#00ff00'],
      [2, 6, '#00ff00'],
    ])
    expect(dots(1)).toEqual([
      [1, 3, '#ff0000'],
      [2, 4, '#00ff00'],
    ])
    expect(dots(-3)).toEqual([[0, 6, '#00ff00']])
    expect(dots(-4)).toBeUndefined()
    expect(dots(4)).toBeUndefined()
  })

  it('形状：序号加 offset，挪出范围的丢掉，文字仍是挪之前那一根的值，颜色取挪之前那一根的', () => {
    const shapes = (offset: number) =>
      toOutput(
        make('marker', offset, {
          shape: 'label',
          position: 'above',
          text: '{value}',
          color_by: 1,
          colors: ['#ff0000', '#00ff00'],
        }),
        columns,
      ).marks?.shapes?.map((shape) => [shape.index, shape.text, shape.color])
    expect(shapes(-1)).toEqual([
      [0, '4', '#00ff00'],
      [2, '6', '#00ff00'],
    ])
    expect(shapes(2)).toEqual([
      [2, '3', '#ff0000'],
      [3, '4', '#00ff00'],
    ])
    expect(shapes(3)).toEqual([[3, '3', '#ff0000']])
    expect(shapes(-500)).toBeUndefined()
  })

  it('没写 offset 的声明：输出与有 offset 这个词之前逐字段相同（线、圆点、形状）', () => {
    expect(toOutput(make('marker'), columns).marks).toStrictEqual({
      dots: [
        { index: 0, price: 3, color: '#999999', size: 7 },
        { index: 1, price: 4, color: '#999999', size: 7 },
        { index: 3, price: 6, color: '#999999', size: 7 },
      ],
    })
    expect(
      toOutput(make('marker', undefined, { shape: 'square' }), columns).marks?.shapes?.map((s) => s.index),
    ).toEqual([0, 1, 3])
    expect(toOutput(make('line'), columns).plots).toStrictEqual([
      { key: 'o0', title: 'X', kind: 'line', color: '#999999', values: [3, 4, null, 6] },
    ])
  })

  it('填充：两条边同 offset 时各自带 offset，引擎照各自的 offset 取点', () => {
    const definition = parsed({
      title: 't',
      outputs: [
        { title: 'A', kind: 'line', color: '#111111', offset: 26 },
        { title: 'B', kind: 'line', color: '#222222', offset: 26 },
      ],
      fills: [{ from: 0, to: 1, color: '#333333' }],
      source: 'x',
    })
    const output = toOutput(definition, [new Float64Array([1]), new Float64Array([2])])
    expect(output.plots.map((plot) => plot.offset)).toEqual([26, 26])
    expect(output.bands).toHaveLength(1)
  })
})

describe('按根背景 background 与 K 线涂色 paint → 引擎', () => {
  const NaN_ = Number.NaN
  const make = (kinds: string[], offsets: (number | undefined)[] = []) =>
    parsed({
      title: 't',
      outputs: kinds.map((kind, index) => ({
        title: `S${index}`,
        kind,
        colors: index % 2 === 0 ? ['#ff0000', '#00ff00', '#0000ff'] : ['#111111', '#222222'],
        ...(offsets[index] === undefined ? {} : { offset: offsets[index] }),
      })),
      source: 'x',
    })
  // 0、1、2 取调色板；NaN 不涂；5 与 -1 越界不涂；1.4 取整是 1；-0.4 取整是 0。
  const column = new Float64Array([0, 1, 2, NaN_, 5, -1, 1.4, -0.4])
  const expected = ['#ff0000', '#00ff00', '#0000ff', null, null, null, '#00ff00', '#ff0000']
  // 背景按不透明度合成 rgba（没写 opacity 是 0.1）；K 线涂色是实色。
  const tint = (rows: (string | null)[], opacity = 0.1) =>
    rows.map((color) => (color ? withOpacity(color, opacity) : null))

  it('background：按根背景，NaN 与越界不涂，值四舍五入取整当下标；不画线、不带 plots', () => {
    const output = toOutput(make(['background']), [column])
    expect(output.backgrounds).toEqual(tint(expected))
    expect(output.backgrounds?.[0]).toBe('rgba(255,0,0,0.1)')
    expect(output.plots).toEqual([])
    expect(output.marks).toBeUndefined()
  })

  it('background 的 opacity：写了就按它合成，0 与 1 也行；paint 的颜色不带透明度', () => {
    const withOpacityOf = (opacity: number) =>
      parsed({
        title: 't',
        outputs: [{ title: 'B', kind: 'background', colors: ['#ff0000', '#00ff00'], opacity }],
        source: 'x',
      })
    for (const opacity of [0, 0.35, 1])
      expect(toOutput(withOpacityOf(opacity), [new Float64Array([1, NaN_])]).backgrounds).toEqual([
        `rgba(0,255,0,${opacity})`,
        null,
      ])
  })

  it('paint：K 线涂色（marks.barColors），同样的规则；不带背景', () => {
    const output = toOutput(make(['paint']), [column])
    expect(output.marks?.barColors).toEqual(expected)
    expect(output.backgrounds).toBeUndefined()
    expect(output.plots).toEqual([])
  })

  it('几个槽同一根都有值时序号大的盖住序号小的；序号大的没有值的那根，序号小的照旧', () => {
    const first = new Float64Array([0, 0, 0, NaN_])
    const second = new Float64Array([1, NaN_, 9, 0])
    for (const kind of ['background', 'paint']) {
      const output = toOutput(make([kind, kind]), [first, second])
      const rows = kind === 'background' ? output.backgrounds : output.marks?.barColors
      // 第 0 根：序号 1 的调色板是 #111111、#222222，值 1 取 #222222 盖住序号 0 的 #ff0000；第 2 根序号 1 越界，序号 0 的留着。
      const want = ['#222222', '#ff0000', '#ff0000', '#111111']
      expect(rows, kind).toEqual(kind === 'background' ? tint(want) : want)
    }
  })

  it('background 与 paint 互不相干：一份声明里各一个', () => {
    const output = toOutput(make(['background', 'paint']), [new Float64Array([0, 1]), new Float64Array([1, 0])])
    expect(output.backgrounds).toEqual(tint(['#ff0000', '#00ff00']))
    expect(output.marks?.barColors).toEqual(['#222222', '#111111'])
  })

  it('与别的输出一起：marker 的 dots 与 barColors 同在 marks 里', () => {
    const mixed = parsed({
      title: 't',
      outputs: [
        { title: 'M', kind: 'marker', color: '#999999' },
        { title: 'P', kind: 'paint', colors: ['#ff0000'] },
      ],
      source: 'x',
    })
    const output = toOutput(mixed, [new Float64Array([3, NaN_]), new Float64Array([0, 0])])
    expect(output.marks?.dots).toHaveLength(1)
    expect(output.marks?.barColors).toEqual(['#ff0000', '#ff0000'])
  })

  it('offset：序号加 offset，挪出 [0, 根数) 的丢掉（跟 marker 同一段逻辑）；没有被挪到的根不涂', () => {
    const short = new Float64Array([0, 1, 2, 0])
    const shifted = (offset: number) => toOutput(make(['background', 'paint'], [offset, offset]), [short, short])
    expect(shifted(1).backgrounds).toEqual(tint([null, '#ff0000', '#00ff00', '#0000ff']))
    expect(shifted(-1).backgrounds).toEqual(tint(['#00ff00', '#0000ff', '#ff0000', null]))
    expect(shifted(-1).marks?.barColors).toEqual(['#222222', null, '#111111', null])
    expect(shifted(9).backgrounds).toEqual([null, null, null, null])
    expect(shifted(-9).marks?.barColors).toEqual([null, null, null, null])
  })

  it('样式页：每色一个 color_<i>_<j> 参数，没有 color_<i>，改了就用新颜色', () => {
    const def = make(['background', 'paint'])
    const keys = studyInputs(def).map((input) => input.key)
    expect(keys).toEqual(['color_0_0', 'color_0_1', 'color_0_2', 'color_1_0', 'color_1_1'])
    const recolored = toOutput(def, [new Float64Array([0, 2]), new Float64Array([1, 0])], {
      palettes: [
        ['#aaaaaa', '#bbbbbb', '#cccccc'],
        ['#dddddd', '#eeeeee'],
      ],
    })
    expect(recolored.backgrounds).toEqual(tint(['#aaaaaa', '#cccccc']))
    expect(recolored.marks?.barColors).toEqual(['#eeeeee', '#dddddd'])
  })

  it('金样例：时段背景按 UTC 小时，K 线涂色两色', () => {
    const sessions = parsed(SESSIONS_SCRIPT)
    const output = toOutput(sessions, [new Float64Array([0, 1, 2, NaN_])])
    expect(output.backgrounds).toEqual(tint([SESSION_ASIA, SESSION_LONDON, SESSION_NEW_YORK, null]))
    expect(studyInputs(sessions).map((input) => input.key)).toEqual(['color_0_0', 'color_0_1', 'color_0_2'])
    const paint = toOutput(parsed(PAINT_SCRIPT), [new Float64Array([0, 1, NaN_])])
    expect(paint.marks?.barColors).toEqual([PAINT_ABOVE, PAINT_BELOW, null])
  })
})

describe('K 线输出 candles → 引擎', () => {
  const NaN_ = Number.NaN
  const col = (...values: number[]) => new Float64Array(values)
  const make = (extra: object = {}) =>
    parsed({
      title: 't',
      overlay: false,
      outputs: [
        { title: 'C', kind: 'candles', ohlc: [1, 2, 3], ...extra },
        { title: 'O', kind: 'none' },
        { title: 'H', kind: 'none' },
        { title: 'L', kind: 'none' },
        { title: 'Tag', kind: 'none' },
      ],
      source: 'x',
    })
  // 收、开、高、低（再加一列给 color_by 的下标）。
  const columns = [col(12, 11, 13, 10), col(10, 12, 12, 9), col(14, 13, 15, 11), col(8, 9, 11, 8), col(0, 1, 1, 0)]

  it('开高低收对得上：本槽是收，ohlc 指的三个槽是开、高、低；kind 是 candles', () => {
    const [plot, ...rest] = toOutput(make(), columns).plots
    expect(rest).toEqual([])
    expect(plot).toMatchObject({ key: 'o0', title: 'C', kind: 'candles', values: [12, 11, 13, 10] })
    expect(plot.ohlc).toEqual({ open: [10, 12, 12, 9], high: [14, 13, 15, 11], low: [8, 9, 11, 8] })
  })

  it('ohlc 里的槽序号照声明取，不是照先后：高低开换个顺序', () => {
    const [plot] = toOutput(make({ ohlc: [3, 1, 2] }), columns).plots
    expect(plot.ohlc).toEqual({ open: [8, 9, 11, 8], high: [10, 12, 12, 9], low: [14, 13, 15, 11] })
  })

  it('某一根四个值（收、开、高、低）缺任何一个，那一根整根是 null（不画）；别的根不受影响', () => {
    for (const missing of [0, 1, 2, 3]) {
      const holes = columns.map((values, slot) =>
        slot === missing ? col(...Array.from(values).map((v, bar) => (bar === 1 ? NaN_ : v))) : values,
      )
      const [plot] = toOutput(make(), holes).plots
      expect(plot.values, `缺槽 ${missing}`).toEqual([12, null, 13, 10])
      expect(plot.ohlc, `缺槽 ${missing}`).toEqual({
        open: [10, null, 12, 9],
        high: [14, null, 15, 11],
        low: [8, null, 11, 8],
      })
    }
  })

  it('没给 color_by 就不给 colors（引擎按收 ≥ 开用涨跌色）；用作 ohlc 的 none 槽不进输出的 plots', () => {
    const output = toOutput(make(), columns)
    expect(output.plots[0].colors).toBeUndefined()
    expect(output.plots).toHaveLength(1)
    expect(output.anchors).toBeUndefined()
  })

  it('给了 color_by：按调色板整根着色，NaN 与越界用 color；调色板的颜色可被图层参数换', () => {
    const colored = make({ color: '#999999', color_by: 4, colors: ['#ff0000', '#00ff00'] })
    expect(toOutput(colored, columns).plots[0].colors).toEqual(['#ff0000', '#00ff00', '#00ff00', '#ff0000'])
    const gaps = [...columns.slice(0, 4), col(NaN_, 7, 1, -3)]
    expect(toOutput(colored, gaps).plots[0].colors).toEqual(['#999999', '#999999', '#00ff00', '#999999'])
    const changed = toOutput(colored, columns, { palettes: [['#111111', '#222222']] }).plots[0].colors
    expect(changed).toEqual(['#111111', '#222222', '#222222', '#111111'])
  })

  it('offset 照样生效（引擎 Plot 的 offset）；0 不写', () => {
    expect(toOutput(make({ offset: 2 }), columns).plots[0].offset).toBe(2)
    expect(toOutput(make(), columns).plots[0].offset).toBeUndefined()
  })

  it('样式页没有 candles 的单一颜色参数，调色板才有；color 可以不写', () => {
    expect(studyInputs(make()).map((input) => input.key)).toEqual([])
    expect(studyInputs(make({ color_by: 4, colors: ['#ff0000', '#00ff00'] })).map((input) => input.key)).toEqual([
      'color_0_0',
      'color_0_1',
    ])
  })

  it('金样例平均 K 线：副图，一个 candles 加三个隐藏槽', () => {
    const ha = parsed(HEIKIN_ASHI_SCRIPT)
    expect(ha.overlay).toBe(false)
    expect(ha.outputs.map((output) => output.kind)).toEqual(['candles', 'none', 'none', 'none'])
    expect(toOutput(ha, [col(12), col(13), col(14), col(8)]).plots[0].ohlc).toEqual({
      open: [13],
      high: [14],
      low: [8],
    })
  })
})

describe('脚本对象 → 引擎的线段与区间框', () => {
  const objects = parsed({
    title: 'objs',
    outputs: [{ title: '隐', kind: 'none' }],
    objects: [
      { title: 'Swing', kind: 'segment', color: '#ffd600', width: 2 },
      { title: 'Guide', kind: 'segment', color: '#00ff00', dashed: true, extend: 'right' },
      { title: 'Zone', kind: 'rect', color: '#2962ff', opacity: 0.3, text: 'Z', width: 2 },
      { title: 'Plain', kind: 'rect', color: '#ff0000' },
    ],
    source: 'x',
  })
  const columns = [new Float64Array(10)]
  const table = [
    [{ id: 1, from: 2, fromPrice: 10, to: 5, toPrice: 14, stop: null }],
    [
      { id: 1, from: 3, fromPrice: 11, to: 6, toPrice: 12, stop: null },
      { id: 2, from: 3, fromPrice: 11, to: 6, toPrice: 12, stop: 8 },
    ],
    [{ id: 1, from: 4, fromPrice: 20, to: 4, toPrice: 15, stop: 7 }],
    [{ id: 1, from: 4, fromPrice: 20, to: 4, toPrice: 15, stop: null }],
  ]

  it('线段：端点、线宽、线色照声明；extend 照声明写，stop 过的不延伸', () => {
    const { segments } = toOutput(objects, columns, {}, {}, table).marks!
    expect(segments).toEqual([
      { from: { index: 2, price: 10 }, to: { index: 5, price: 14 }, color: '#ffd600', width: 2, extend: 'none' },
      {
        from: { index: 3, price: 11 },
        to: { index: 6, price: 12 },
        color: '#00ff00',
        width: 1,
        dashed: true,
        extend: 'right',
      },
      {
        from: { index: 3, price: 11 },
        to: { index: 6, price: 12 },
        color: '#00ff00',
        width: 1,
        dashed: true,
        extend: 'none',
      },
    ])
  })

  it('区间框：to 是 stop 那一根（没 stop 是 null），填充按不透明度合成、边是实色，text 照写', () => {
    const { rects } = toOutput(objects, columns, {}, {}, table).marks!
    expect(rects).toEqual([
      {
        from: 4,
        to: 7,
        top: 20,
        bottom: 15,
        fill: 'rgba(41,98,255,0.3)',
        border: '#2962ff',
        borderWidth: 2,
        text: 'Z',
      },
      { from: 4, to: null, top: 20, bottom: 15, fill: 'rgba(255,0,0,0.15)', border: '#ff0000', borderWidth: 1 },
    ])
  })

  it('stop 在左沿之前的框按左沿；没有对象时 marks 里没有线段与框', () => {
    const early = toOutput(objects, columns, {}, {}, [
      [],
      [],
      [{ id: 1, from: 6, fromPrice: 2, to: 6, toPrice: 1, stop: 3 }],
      [],
    ])
    expect(early.marks?.rects?.[0]).toMatchObject({ from: 6, to: 6 })
    expect(toOutput(objects, columns, {}, {}, [[], [], [], []]).marks).toBeUndefined()
    expect(toOutput(objects, columns).marks).toBeUndefined()
  })

  it('样式页：每种对象一个 obj_k 颜色参数（在别的颜色后面），改了颜色线段与框都用新的', () => {
    const colors = studyInputs(objects).filter((input) => input.type === 'color')
    expect(colors.map((input) => input.key)).toEqual(['obj_0', 'obj_1', 'obj_2', 'obj_3'])
    expect(colors[2]).toMatchObject({ label: 'Zone 的颜色', default: '#2962ff', legend: false })
    const output = toOutput(objects, columns, { objects: ['#111111', '#222222', '#333333', '#444444'] }, {}, table)
    expect(output.marks?.segments?.map((segment) => segment.color)).toEqual(['#111111', '#222222', '#222222'])
    expect(output.marks?.rects?.[0]).toMatchObject({ border: '#333333', fill: 'rgba(51,51,51,0.3)' })
  })

  it('只用 out / input 的旧脚本：样式页的参数与翻译跟以前一样，没有对象的槽', () => {
    expect(studyInputs(parsed(RSI_SCRIPT)).map((input) => input.key)).toEqual([
      'length',
      'lower',
      'upper',
      'color_0',
      'level_0',
      'level_1',
      'lband_0',
    ])
    const output = toOutput(parsed(RSI_SCRIPT), [new Float64Array([50])])
    expect(output.marks).toBeUndefined()
    expect(Object.keys(output).sort()).toEqual(['levelBands', 'levels', 'plots', 'bands'].sort())
  })
})

class FakeScriptWorker {
  onmessage: ((event: MessageEvent<FromScript>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  sent: ToScript[] = []
  terminated = false
  private listeners: Record<string, ((event: Event) => void)[]> = {}

  postMessage(message: ToScript) {
    this.sent.push(message)
  }

  terminate() {
    this.terminated = true
  }

  addEventListener(type: string, listener: (event: Event) => void) {
    ;(this.listeners[type] ??= []).push(listener)
  }

  removeEventListener(type: string, listener: (event: Event) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((entry) => entry !== listener)
  }

  emitMessage(data: FromScript) {
    const event = { data } as MessageEvent<FromScript>
    this.onmessage?.(event)
    for (const listener of this.listeners.message ?? []) listener(event)
  }

  emitError(message: string) {
    const event = { message, preventDefault() {} } as ErrorEvent
    this.onerror?.(event)
    for (const listener of this.listeners.error ?? []) listener(event)
  }
}

describe('脚本 Worker 客户端：初始化失败与实例替换', () => {
  let instances: FakeScriptWorker[] = []

  const installFakeWorker = () => {
    instances = []
    vi.stubGlobal(
      'Worker',
      class extends FakeScriptWorker {
        constructor() {
          super()
          instances.push(this)
        }
      },
    )
  }

  afterEach(() => {
    const active = instances.at(-1)
    if (active && !active.terminated) active.emitMessage({ type: 'init-error', error: 'cleanup' })
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('引擎初始化失败时结算该实例全部待处理请求并废弃实例，下一次提交重建后运行', async () => {
    installFakeWorker()
    const first = runInWorker('src-1', new Float64Array(6), 1)
    const second = runInWorker('src-2', new Float64Array(6), 1)
    expect(instances).toHaveLength(1)
    const stale = instances[0]
    expect(stale.sent.map((message) => message.source)).toEqual(['src-1', 'src-2'])

    stale.emitMessage({ type: 'init-error', error: 'Failed to fetch dynamically imported module' })
    expect(stale.terminated).toBe(true)
    await expect(first).resolves.toEqual({ ok: false, error: '脚本引擎加载失败' })
    await expect(second).resolves.toEqual({ ok: false, error: '脚本引擎加载失败' })

    const third = runInWorker('src-3', new Float64Array(6), 1)
    expect(instances).toHaveLength(2)
    expect(stale.sent).toHaveLength(2)
    const fresh = instances[1]
    expect(fresh.sent.map((message) => message.source)).toEqual(['src-3'])
    const output = new Float64Array([42])
    fresh.emitMessage({ type: 'started', id: fresh.sent[0].id })
    fresh.emitMessage({ type: 'result', id: fresh.sent[0].id, outputs: [output], objects: [] })
    await expect(third).resolves.toEqual({ ok: true, outputs: [output], objects: [] })
  })

  it('实例替换后，旧实例迟到的消息、错误与定时器都不能让新实例上的请求失败', async () => {
    vi.useFakeTimers()
    installFakeWorker()
    const failed = runInWorker('old-src', new Float64Array(6), 1)
    const stale = instances[0]
    const staleId = stale.sent[0].id
    // 旧实例曾发过 started（挂上运行计时器），随后在定时器到点前因引擎初始化失败被替换。
    const staleCallback = vi.fn()
    const realSetTimeout = globalThis.setTimeout
    let capturedStaleTimer: (() => void) | null = null
    const intercept = ((callback: () => void, delay?: number) => {
      if (capturedStaleTimer === null) {
        capturedStaleTimer = () => {
          staleCallback()
          callback()
        }
      }
      return realSetTimeout(callback, delay)
    }) as typeof setTimeout
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(intercept)
    stale.emitMessage({ type: 'started', id: staleId })
    timeoutSpy.mockRestore()
    expect(capturedStaleTimer).not.toBeNull()

    stale.emitMessage({ type: 'init-error', error: 'engine failed' })
    await expect(failed).resolves.toEqual({ ok: false, error: '脚本引擎加载失败' })

    let settled = false
    const pending = runInWorker('new-src', new Float64Array(6), 1).then((result) => {
      settled = true
      return result
    })
    expect(instances).toHaveLength(2)
    const fresh = instances[1]
    const freshId = fresh.sent[0].id

    // 旧实例迟到的各类回调与强制触发的旧定时器，都不该动摇新实例与待处理请求。
    stale.emitMessage({ type: 'init-error', error: 'late init-error' })
    stale.emitMessage({ type: 'error', id: freshId, error: 'late error' })
    stale.emitMessage({ type: 'result', id: freshId, outputs: [], objects: [] })
    stale.emitMessage({ type: 'started', id: freshId })
    stale.emitError('late worker error')
    capturedStaleTimer!()
    vi.advanceTimersByTime(RUN_TIMEOUT + 500)
    await Promise.resolve()

    expect(staleCallback).toHaveBeenCalledTimes(1)
    expect(fresh.terminated).toBe(false)
    expect(settled).toBe(false)

    const output = new Float64Array([7])
    fresh.emitMessage({ type: 'started', id: freshId })
    fresh.emitMessage({ type: 'result', id: freshId, outputs: [output], objects: [] })
    await expect(pending).resolves.toEqual({ ok: true, outputs: [output], objects: [] })
  })

  it('普通错误只结算对应请求、不销毁 Worker；started 后超时才销毁并允许下次重建', async () => {
    vi.useFakeTimers()
    installFakeWorker()
    const bad = runInWorker('bad-src', new Float64Array(6), 1)
    const good = runInWorker('good-src', new Float64Array(6), 1)
    const current = instances[0]
    current.emitMessage({ type: 'error', id: current.sent[0].id, error: 'compile error' })
    await expect(bad).resolves.toEqual({ ok: false, error: 'compile error' })
    expect(current.terminated).toBe(false)

    const output = new Float64Array([9])
    current.emitMessage({ type: 'started', id: current.sent[1].id })
    current.emitMessage({ type: 'result', id: current.sent[1].id, outputs: [output], objects: [] })
    await expect(good).resolves.toEqual({ ok: true, outputs: [output], objects: [] })

    const hung = runInWorker('hung-src', new Float64Array(6), 1)
    current.emitMessage({ type: 'started', id: current.sent[2].id })
    vi.advanceTimersByTime(RUN_TIMEOUT)
    await expect(hung).resolves.toEqual({ ok: false, error: `timeout: ran over ${RUN_TIMEOUT} ms` })
    expect(current.terminated).toBe(true)

    const recovered = runInWorker('after-timeout', new Float64Array(6), 1)
    expect(instances).toHaveLength(2)
    const nextWorker = instances[1]
    const recoveredOut = new Float64Array([11])
    nextWorker.emitMessage({ type: 'result', id: nextWorker.sent[0].id, outputs: [recoveredOut], objects: [] })
    await expect(recovered).resolves.toEqual({ ok: true, outputs: [recoveredOut], objects: [] })
  })
})
