// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from './config'
import {
  PANEL_OBJECT,
  countRows,
  fieldRows,
  locateSettings,
  nextSettingsTarget,
  resetLayerParams,
  restoreActions,
  rowMatches,
  samePlace,
  settingsObjects,
  settingsSegments,
  visibleFields,
} from './settings-model'
import type { FieldSpec, LayerInput, PanelSpec } from './types'

const fields: FieldSpec[] = [
  { key: 'tf', label: '周期', tab: 'interval', type: 'enum', default: 'm5', options: [['m5', 'M5']] },
  { key: 'size', label: '非时间柱大小', tab: 'source', type: 'number', default: 100 },
  { key: 'grid', label: '网格', tab: 'style', type: 'bool', default: true },
  { key: 'fpMode', label: '模式', tab: 'footprint', group: '显示', type: 'enum', default: 'a', options: [['a', 'A']] },
  { key: 'fpRate', label: '失衡比', tab: 'footprint', group: '失衡', type: 'number', default: 150 },
  { key: 'fpBold', label: '加粗', tab: 'footprint', group: '失衡', type: 'bool', default: false },
]
const spec: PanelSpec = {
  kind: 'chart',
  settingsTitle: '主图',
  objectTabs: ['footprint'],
  tabs: [
    ['source', '来源'],
    ['style', '样式'],
    ['empty', '空节'],
    ['footprint', '足迹图'],
  ],
  fields,
  Body: () => null,
}

describe('设置窗结构', () => {
  it('面板本体的页签只放 tabs 里声明、且有字段的；没声明的 tab（周期）不出现', () => {
    const [main] = settingsObjects(spec, emptyConfig(), (layer) => layer.ref)
    expect(main.id).toBe(PANEL_OBJECT)
    expect(main.name).toBe('主图')
    expect(main.tabs.map((tab) => tab.id)).toEqual(['source', 'style', 'footprint'])
  })

  it('普通页签整页一组、重置清整个页签；足迹图这类页内按字段 group 分组、重置只改那一组', () => {
    const [main] = settingsObjects(spec, emptyConfig(), (layer) => layer.ref)
    const [source, , footprint] = main.tabs
    expect(source.groups.map((group) => [group.name, group.fields.length, group.resetsTab])).toEqual([
      ['来源', 1, true],
    ])
    expect(footprint.groups.map((group) => [group.id, group.name, group.fields.length, group.resetsTab])).toEqual([
      ['footprint:显示', '显示', 1, false],
      ['footprint:失衡', '失衡', 2, false],
    ])
  })

  it('图层各占一个对象、没有页签', () => {
    const config = { ...emptyConfig(), layers: [{ id: 'l1', ref: 'cvd', hidden: false }] }
    const objects = settingsObjects(spec, config, (layer) => layer.ref.toUpperCase())
    expect(objects.map((item) => [item.id, item.kind, item.name, item.tabs.length])).toEqual([
      [PANEL_OBJECT, 'panel', '主图', 3],
      ['l1', 'layer', 'CVD', 0],
    ])
  })

  it('面板有列、工具条时它们也是页签，排在字段页签后面', () => {
    const withColumns: PanelSpec = {
      ...spec,
      columns: [{ id: 'a', label: 'A', width: 80 }],
      tools: [{ id: 't', label: 'T', side: 'left', render: () => null, menu: () => ({ type: 'separator' }) }],
    }
    const [main] = settingsObjects(withColumns, emptyConfig(), (layer) => layer.ref)
    expect(main.tabs.map((tab) => [tab.id, tab.kind])).toEqual([
      ['source', 'fields'],
      ['style', 'fields'],
      ['footprint', 'fields'],
      ['columns', 'columns'],
      ['toolbar', 'toolbar'],
    ])
  })

  it('同名的图层从第二个起带序号（两个 RSI、几条提醒）', () => {
    const layers = ['rsi', 'cvd', 'rsi', 'rsi'].map((ref, index) => ({ id: `l${index}`, ref, hidden: false }))
    const objects = settingsObjects(spec, { ...emptyConfig(), layers }, (layer) => layer.ref.toUpperCase())
    expect(objects.filter((item) => item.kind === 'layer').map((item) => item.name)).toEqual([
      'RSI',
      'CVD',
      'RSI 2',
      'RSI 3',
    ])
  })

  it('落点：页签 id、页签里一组的 id、图层 id；不给或找不到回第一页', () => {
    const config = { ...emptyConfig(), layers: [{ id: 'l1', ref: 'cvd', hidden: false }] }
    const objects = settingsObjects(spec, config, (layer) => layer.ref)
    expect(locateSettings(objects, 'footprint')).toEqual({ object: PANEL_OBJECT, tab: 'footprint' })
    expect(locateSettings(objects, 'footprint:失衡')).toEqual({ object: PANEL_OBJECT, tab: 'footprint' })
    expect(locateSettings(objects, 'style')).toEqual({ object: PANEL_OBJECT, tab: 'style' })
    expect(locateSettings(objects, 'l1')).toEqual({ object: 'l1', tab: null })
    expect(locateSettings(objects, 'templates')).toEqual({ object: PANEL_OBJECT, tab: 'source' })
    expect(locateSettings(objects, '')).toEqual({ object: PANEL_OBJECT, tab: 'source' })
    expect(locateSettings(objects, undefined)).toEqual({ object: PANEL_OBJECT, tab: 'source' })
    expect(samePlace(locateSettings(objects, ''), locateSettings(objects, 'source'))).toBe(true)
    expect(samePlace(locateSettings(objects, 'style'), locateSettings(objects, 'source'))).toBe(false)
  })

  it('图层页的重置只清页上的参数：比较图层的品种不在页上，留着', () => {
    const inputs: LayerInput[] = [
      {
        key: 'style',
        label: '样式',
        type: 'enum',
        default: 'line',
        options: [
          ['line', '线'],
          ['area', '面积'],
        ],
      },
      { key: 'color', label: '颜色', type: 'color', default: '#3c86d8' },
    ]
    expect(resetLayerParams({ symbol: 'SIM2USDT-PERP.SIM', style: 'area', color: '#3fa652' }, inputs)).toEqual({
      symbol: 'SIM2USDT-PERP.SIM',
    })
    expect(resetLayerParams({ length: 21 }, '这个图层没有参数')).toEqual({ length: 21 })
  })
})

describe('settings 动作之后看哪一页', () => {
  const config = { ...emptyConfig(), layers: [{ id: 'l1', ref: 'cvd', hidden: false }] }
  const objects = settingsObjects(spec, config, (layer) => layer.ref)

  it('关着：打开落在指定页，不指定是第一页（空串）', () => {
    expect(nextSettingsTarget(objects, null, { target: '' })).toBe('')
    expect(nextSettingsTarget(objects, null, { target: 'style' })).toBe('style')
    expect(nextSettingsTarget(objects, null, { target: 'style', toggle: true })).toBe('style')
  })
  it('开着：toggle 同一页是关，不带目标的 toggle 总是关，别的页是切过去', () => {
    expect(nextSettingsTarget(objects, 'style', { target: 'style', toggle: true })).toBeNull()
    expect(nextSettingsTarget(objects, 'style', { target: '', toggle: true })).toBeNull()
    expect(nextSettingsTarget(objects, '', { target: 'source', toggle: true })).toBeNull()
    expect(nextSettingsTarget(objects, 'style', { target: 'footprint', toggle: true })).toBe('footprint')
    expect(nextSettingsTarget(objects, 'style', { target: 'l1', toggle: true })).toBe('l1')
  })
  it('开着：不带目标的打开保持原样；指定别的页是切过去；同一页再打开还是开着', () => {
    expect(nextSettingsTarget(objects, 'style', { target: '' })).toBe('style')
    expect(nextSettingsTarget(objects, 'style', { target: 'footprint' })).toBe('footprint')
    expect(nextSettingsTarget(objects, 'style', { target: 'style' })).toBe('style')
  })
  it('target 为 null 是关', () => {
    expect(nextSettingsTarget(objects, 'style', { target: null })).toBeNull()
    expect(nextSettingsTarget(objects, null, { target: null })).toBeNull()
  })
})

describe('分段、成对的色块与搜索', () => {
  const pair: FieldSpec[] = [
    { key: 'up', label: '上涨', rowLabel: '实体', tab: 'a', type: 'color', default: '', pairedWith: 'down' },
    { key: 'down', label: '下跌', tab: 'a', type: 'color', default: '' },
    { key: 'grid', label: '网格线', tab: 'a', type: 'bool', default: true },
    { key: 'only', label: '只在折线', tab: 'a', type: 'bool', default: true, visibleWhen: (s) => s.grid === false },
  ]

  it('settingsSegments：按 tabSegments 分段，没列进段的排最后不带标题，不列出的分类不出现', () => {
    const grouped: PanelSpec = {
      ...spec,
      tabs: [
        ['source', '来源'],
        ['style', '样式'],
        ['footprint', '足迹图'],
      ],
      tabSegments: [
        ['基础', ['source']],
        ['订单流', ['footprint']],
      ],
      unlistedTabs: ['style'],
    }
    const [main] = settingsObjects(grouped, emptyConfig(), (layer) => layer.ref)
    expect(settingsSegments(grouped, main.tabs).map((seg) => [seg.name, seg.tabs.map((tab) => tab.id)])).toEqual([
      ['基础', ['source']],
      ['订单流', ['footprint']],
    ])
  })

  it('fieldRows：pairedWith 指着的字段并进第一个的行，行名取 rowLabel', () => {
    const rows = fieldRows(pair)
    expect(rows.map((row) => [row.field.key, row.partner?.key])).toEqual([
      ['up', 'down'],
      ['grid', undefined],
      ['only', undefined],
    ])
  })

  it('visibleFields：visibleWhen 不满足的不画；countRows 只数画出来的行', () => {
    expect(visibleFields(pair, { grid: true }).map((field) => field.key)).toEqual(['up', 'down', 'grid'])
    expect(visibleFields(pair, { grid: false }).map((field) => field.key)).toEqual(['up', 'down', 'grid', 'only'])
    const tab = { groups: [{ fields: pair }] } as never
    expect(countRows(tab, { grid: true })).toBe(2)
    expect(countRows(tab, { grid: false })).toBe(3)
  })

  it('rowMatches：比行名和两个字段各自的名称，不比说明；空串全匹配', () => {
    const [row] = fieldRows(pair)
    expect(rowMatches(row, '实体')).toBe(true)
    expect(rowMatches(row, '下跌')).toBe(true)
    expect(rowMatches(row, '网格')).toBe(false)
    expect(rowMatches(row, '  ')).toBe(true)
    expect(rowMatches({ field: { ...pair[2], tip: '画横线' } }, '横线')).toBe(false)
  })
})

describe('restoreActions（取消改回打开时的样子）', () => {
  const base = emptyConfig()
  it('改过的设置改回去；打开时没有的（跟默认）改回默认值', () => {
    const before = { ...base, settings: { grid: false } }
    const now = { ...base, settings: { grid: true, tf: 'm1' } }
    expect(restoreActions(spec, before, now)).toEqual([
      { type: 'set', key: 'grid', value: false },
      { type: 'set', key: 'tf', value: 'm5' },
    ])
  })
  it('没改动不发动作；全局设置（pref）不在这里还原', () => {
    expect(restoreActions(spec, base, base)).toEqual([])
    const prefSpec: PanelSpec = {
      ...spec,
      fields: [{ key: 'one', label: '一键', tab: 'style', type: 'bool', default: false, pref: 'oneTap' }],
    }
    expect(restoreActions(prefSpec, base, { ...base, settings: { one: true } })).toEqual([])
  })
  it('图层的显示与参数改回', () => {
    const before = { ...base, layers: [{ id: 'l1', ref: 'cvd', hidden: false, params: { length: 14 } }] }
    const now = { ...base, layers: [{ id: 'l1', ref: 'cvd', hidden: true, params: { length: 30 } }] }
    expect(restoreActions(spec, before, now)).toEqual([
      { type: 'layer', id: 'l1', hidden: false, params: { length: 14 } },
    ])
  })
})
