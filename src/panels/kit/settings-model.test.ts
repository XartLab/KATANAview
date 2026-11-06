// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from './config'
import {
  DOCK_MIN_MAIN,
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  PANEL_OBJECT,
  clampDockWidth,
  fitTabs,
  dockMode,
  locateSettings,
  nextSettingsTarget,
  resetLayerParams,
  samePlace,
  settingsObjects,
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

describe('设置栏结构', () => {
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

describe('设置栏的宽度', () => {
  it('夹进 240..480 并取整', () => {
    expect(clampDockWidth(100)).toBe(DOCK_WIDTH_MIN)
    expect(clampDockWidth(900)).toBe(DOCK_WIDTH_MAX)
    expect(clampDockWidth(301.6)).toBe(302)
  })

  it('图表区域剩下不到 360px 就改成浮在图上的抽屉；没量到宽度时按并排', () => {
    expect(dockMode(1000, 280)).toBe('docked')
    expect(dockMode(280 + DOCK_MIN_MAIN, 280)).toBe('docked')
    expect(dockMode(280 + DOCK_MIN_MAIN - 1, 280)).toBe('drawer')
    expect(dockMode(500, 280)).toBe('drawer')
    expect(dockMode(0, 280)).toBe('docked')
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

describe('fitTabs', () => {
  const widths = [30, 30, 30, 30, 30]
  it('全放得下就全放，不留 ⌄ 的位置', () => {
    expect(fitTabs(widths, 5 * 30 + 4 * 10, 10, 0, 30)).toEqual([0, 1, 2, 3, 4])
  })
  it('放不下：从头往后放，放不下的整个收起，宽度不超过可用宽度（扣掉 ⌄）', () => {
    const shown = fitTabs(widths, 150, 10, 0, 30)
    expect(shown).toEqual([0, 1, 2])
    expect(shown.length * 30 + (shown.length - 1) * 10 + 30).toBeLessThanOrEqual(150)
  })
  it('当前页签在后面：它先占位，前面的少放几个，它永远在里面', () => {
    expect(fitTabs(widths, 150, 10, 4, 30)).toEqual([0, 1, 4])
    expect(fitTabs(widths, 150, 10, 3, 30)).toEqual([0, 1, 3])
  })
  it('一个页签就比条还宽：只留当前这个', () => {
    expect(fitTabs([200, 30], 100, 10, 1, 30)).toEqual([1])
    expect(fitTabs([200, 30], 100, 10, 0, 30)).toEqual([0])
  })
})
