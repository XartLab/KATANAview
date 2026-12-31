// SPDX-License-Identifier: AGPL-3.0-only
import { confirmAboveField } from './order/confirm-rule'
import { describe, expect, it } from 'vite-plus/test'
import {
  addLayer,
  coerce,
  emptyConfig,
  isLayer,
  moveColumn,
  moveLayer,
  moveTool,
  orderedTools,
  resolveColumns,
  resolveSettings,
  setSetting,
  setToolHidden,
  textMaxLength,
  updateColumn,
  updateLayer,
} from './config'
import type { FieldSpec, Layer, PanelConfig, PanelSpec } from './types'

const fields: FieldSpec[] = [
  { key: 'grid', label: '网格', tab: 'g', type: 'bool', default: true },
  { key: 'rate', label: '比例', tab: 'g', type: 'number', default: 150, min: 100, max: 1000 },
  {
    key: 'mode',
    label: '模式',
    tab: 'g',
    type: 'enum',
    default: 'a',
    options: [
      ['a', 'A'],
      ['b', 'B'],
    ],
  },
  {
    key: 'favs',
    label: '收藏',
    tab: 'g',
    type: 'multi',
    default: ['M5'],
    options: [
      ['M1', 'M1'],
      ['M5', 'M5'],
      ['H1', 'H1'],
    ],
  },
  { key: 'color', label: '颜色', tab: 'g', type: 'color', default: '' },
]
const spec: PanelSpec = {
  kind: 'test',
  tabs: [['g', '常规']],
  fields,
  Body: () => null,
  columns: [
    { id: 'price', label: '价格', width: 80, fixed: true },
    { id: 'size', label: '数量', width: 60 },
    { id: 'note', label: '备注', width: 100, visible: false },
  ],
  tools: [
    { id: 'symbol', label: '品种', side: 'left', keep: true, render: () => null, menu: () => ({ type: 'separator' }) },
    { id: 'grid', label: '网格', side: 'right', render: () => null, menu: () => ({ type: 'separator' }) },
  ],
}

describe('设置模型', () => {
  it('coerce 接受命令行写法，拒绝非法值', () => {
    expect(coerce(fields[0], 'off')).toBe(false)
    expect(coerce(fields[1], '2000')).toBe(1000)
    expect(coerce(fields[1], 'abc')).toBeUndefined()
    expect(coerce(fields[2], 'c')).toBeUndefined()
    expect(coerce(fields[3], 'H1,M1')).toEqual(['M1', 'H1'])
    expect(coerce(fields[4], '#ABCDEF')).toBe('#abcdef')
    expect(coerce(fields[4], 'red')).toBeUndefined()
  })

  it('文本字段长度上限：省略默认 200，null 或非有限数不设上限且不向 DOM 透传 Infinity', () => {
    const defaultField: FieldSpec = { key: 'a', label: 'A', tab: 'g', type: 'text', default: '' }
    const fixedField: FieldSpec = { key: 'b', label: 'B', tab: 'g', type: 'text', default: '', maxLength: 10 }
    const nullField: FieldSpec = { key: 'c', label: 'C', tab: 'g', type: 'text', default: '', maxLength: null }
    const infField: FieldSpec = { key: 'd', label: 'D', tab: 'g', type: 'text', default: '', maxLength: Infinity }
    const huge = 'x'.repeat(40_000)

    expect(textMaxLength(defaultField.maxLength)).toBe(200)
    expect(textMaxLength(fixedField.maxLength)).toBe(10)
    expect(textMaxLength(nullField.maxLength)).toBeUndefined()
    expect(textMaxLength(infField.maxLength)).toBeUndefined()

    expect(coerce(defaultField, 'a'.repeat(200))).toBe('a'.repeat(200))
    expect(coerce(defaultField, 'a'.repeat(201))).toBeUndefined()
    expect(coerce(fixedField, 'a'.repeat(10))).toBe('a'.repeat(10))
    expect(coerce(fixedField, 'a'.repeat(11))).toBeUndefined()
    expect(coerce(nullField, huge)).toBe(huge)
    expect(coerce(infField, huge)).toBe(huge)
    expect(coerce(nullField, 123)).toBeUndefined()
  })

  it('全局设置（pref）不存进面板配置，Agent 经 set 也改不了：只能在界面里改', () => {
    const global = { ...spec, fields: [...spec.fields, confirmAboveField('a')] }
    expect(setSetting(global, emptyConfig(), 'confirmAbove', '100')).toMatch(/只能在界面的设置里改/)
  })

  it('只存与默认值不同的项，非法覆盖项回落默认', () => {
    const changed = setSetting(spec, emptyConfig(), 'rate', 200)
    if (typeof changed === 'string') throw new Error(changed)
    expect(changed.settings).toEqual({ rate: 200 })
    const back = setSetting(spec, changed, 'rate', 150)
    if (typeof back === 'string') throw new Error(back)
    expect(back.settings).toEqual({})
    expect(resolveSettings(spec, { rate: 'x', mode: 'zzz', unknown: 1 } as never)).toEqual({
      grid: true,
      rate: 150,
      mode: 'a',
      favs: ['M5'],
      color: '',
    })
    expect(setSetting(spec, emptyConfig(), 'nope', 1)).toBe('没有设置项 nope')
  })

  it('列：保存的顺序优先，新列补后面，固定列不能隐藏', () => {
    expect(
      resolveColumns(spec.columns, [
        { id: 'size', visible: false, width: 999 },
        { id: 'gone', visible: true, width: 10 },
      ]),
    ).toEqual([
      { id: 'size', visible: false, width: 480 },
      { id: 'price', visible: true, width: 80 },
      { id: 'note', visible: false, width: 100 },
    ])
    expect(updateColumn(spec.columns, emptyConfig(), 'price', { visible: false })).toBe('价格 是固定列')
    const moved = moveColumn(spec.columns, emptyConfig(), 'note', 0)
    if (typeof moved === 'string') throw new Error(moved)
    expect(moved.columns.map((column) => column.id)).toEqual(['note', 'price', 'size'])
  })

  it('工具条：常驻工具不能隐藏，可以重排', () => {
    expect(setToolHidden(spec.tools, emptyConfig(), 'symbol', true)).toBe('品种 不能隐藏')
    const hidden = setToolHidden(spec.tools, emptyConfig(), 'grid', true)
    if (typeof hidden === 'string') throw new Error(hidden)
    expect(orderedTools(spec.tools!, hidden.toolbar).map((entry) => [entry.tool.id, entry.hidden])).toEqual([
      ['symbol', false],
      ['grid', true],
    ])
    const moved = moveTool(spec.tools, hidden, 'grid', 0)
    if (typeof moved === 'string') throw new Error(moved)
    expect(orderedTools(spec.tools!, moved.toolbar).map((entry) => entry.tool.id)).toEqual(['grid', 'symbol'])
  })

  it('图层参数：整份替换，空对象恢复默认；形状不合法的拒绝', () => {
    const added = addLayer(emptyConfig(), 'rsi', 'l1')
    if (typeof added === 'string') throw new Error(added)
    const tuned = updateLayer(added, 'l1', { params: { length: 21, source: 'hl2' } })
    if (typeof tuned === 'string') throw new Error(tuned)
    expect(tuned.layers[0]).toEqual({ id: 'l1', ref: 'rsi', hidden: false, params: { length: 21, source: 'hl2' } })
    const reset = updateLayer(tuned, 'l1', { params: {} })
    if (typeof reset === 'string') throw new Error(reset)
    expect(reset.layers[0]).toEqual({ id: 'l1', ref: 'rsi', hidden: false })
    expect(updateLayer(added, 'l1', { params: { length: Number.NaN } })).toBe('参数不合法')
    expect(isLayer({ id: 'l1', ref: 'rsi', hidden: false, params: { length: [1] } })).toBe(false)
    expect(isLayer({ id: 'l1', ref: 'rsi', hidden: false })).toBe(true)
  })

  it('指标脚本图层保留完整定义并拒绝非文本来源', () => {
    const added = addLayer(emptyConfig(), 'script', 'l1', undefined, '{"title":"x"}')
    if (typeof added === 'string') throw new Error(added)
    expect(added.layers[0]).toEqual({ id: 'l1', ref: 'script', hidden: false, script: '{"title":"x"}' })
    expect(isLayer(added.layers[0])).toBe(true)
    const source = '// 长脚本\n'.repeat(40000)
    expect(addLayer(emptyConfig(), 'pine', 'l1', undefined, source)).toMatchObject({ layers: [{ script: source }] })
    expect(isLayer({ id: 'l1', ref: 'script', hidden: false, script: 1 })).toBe(false)
  })

  const change = (config: PanelConfig, ...args: [Parameters<typeof updateLayer>[2], Layer?]) => {
    const next = updateLayer(config, 'l1', ...args)
    if (typeof next === 'string') throw new Error(next)
    return next
  }

  it('脚本图层换脚本、改参数：还是那一层，改之前的留在 before；再切回去就是对调；不比了就去掉', () => {
    const added = addLayer(emptyConfig(), 'pine', 'l1', { n: 1 }, 'old')
    if (typeof added === 'string') throw new Error(added)
    const saved = change(added, { script: 'new' })
    expect(saved.layers).toEqual([
      {
        id: 'l1',
        ref: 'pine',
        hidden: false,
        script: 'new',
        params: { n: 1 },
        before: { script: 'old', params: { n: 1 } },
      },
    ])
    expect(isLayer(saved.layers[0])).toBe(true)
    // 显示、折叠不算改动；写成一样的参数也不算。
    expect(change(change(saved, { hidden: true }), { params: { n: 1 } }).layers[0]!.before).toEqual({
      script: 'old',
      params: { n: 1 },
    })
    const back = change(saved, { script: 'old', params: { n: 1 } })
    expect(back.layers[0]).toMatchObject({ script: 'old', before: { script: 'new', params: { n: 1 } } })
    expect('before' in change(back, { before: null }).layers[0]!).toBe(false)
    const source = '// 长脚本\n'.repeat(40000)
    expect(updateLayer(added, 'l1', { script: source })).toMatchObject({ layers: [{ script: source }] })
    expect(isLayer({ id: 'l1', ref: 'pine', hidden: false, script: 'a', before: { script: 1 } })).toBe(false)
  })

  it('设置栏里连着调几下算一轮：before 是这一轮开始时的，调回原样就当没改', () => {
    const added = addLayer(emptyConfig(), 'pine', 'l1', { n: 1 }, 'old')
    if (typeof added === 'string') throw new Error(added)
    const start = change(added, { params: { n: 2 } })
    const since = start.layers[0]!
    const twice = change(change(start, { params: { n: 3 } }, since), { params: { n: 4 } }, since)
    expect(twice.layers[0]).toMatchObject({ params: { n: 4 }, before: { script: 'old', params: { n: 2 } } })
    expect(change(twice, { params: { n: 2 } }, since).layers[0]).toEqual(since)
  })

  it('图层折叠只存 true（展开就去掉）；折叠的类型不对不收；moveLayer 按下标挪、超出夹到头尾、没有的 id 报错', () => {
    const base = ['a', 'b', 'c'].reduce((config, id) => {
      const next = addLayer(config, 'rsi', id)
      if (typeof next === 'string') throw new Error(next)
      return next
    }, emptyConfig())
    const folded = updateLayer(base, 'b', { collapsed: true })
    if (typeof folded === 'string') throw new Error(folded)
    expect(folded.layers[1]).toEqual({ id: 'b', ref: 'rsi', hidden: false, collapsed: true })
    const open = updateLayer(folded, 'b', { collapsed: false })
    if (typeof open === 'string') throw new Error(open)
    expect('collapsed' in open.layers[1]).toBe(false)
    expect(isLayer({ id: 'l1', ref: 'rsi', hidden: false, collapsed: true })).toBe(true)
    expect(isLayer({ id: 'l1', ref: 'rsi', hidden: false, collapsed: 'yes' })).toBe(false)
    const moved = moveLayer(folded, 'c', 0)
    if (typeof moved === 'string') throw new Error(moved)
    expect(moved.layers.map((layer) => layer.id)).toEqual(['c', 'a', 'b'])
    expect(moved.layers[2].collapsed).toBe(true)
    const clamped = moveLayer(base, 'a', 99)
    if (typeof clamped === 'string') throw new Error(clamped)
    expect(clamped.layers.map((layer) => layer.id)).toEqual(['b', 'c', 'a'])
    expect(moveLayer(base, 'b', 1)).toBe(base)
    expect(moveLayer(base, 'gone', 0)).toBe('没有图层 gone')
  })
})
