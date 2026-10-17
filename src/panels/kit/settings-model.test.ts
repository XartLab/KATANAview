// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from './config'
import { PANEL_PAGE, locateSettings, resetLayerParams, settingsPages } from './settings-model'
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
    ['footprint', 'Footprint'],
  ],
  fields,
  Body: () => null,
}

describe('设置窗结构', () => {
  it('主页只放 tabs 里声明、且有字段的小节；没声明的 tab（周期）不出现', () => {
    const [main] = settingsPages(spec, emptyConfig(), (layer) => layer.ref)
    expect(main.id).toBe(PANEL_PAGE)
    expect(main.name).toBe('主图')
    expect(main.sections.map((section) => section.id)).toEqual(['source', 'style'])
  })

  it('单独成页的小节按字段 group 分节，图层各占一页', () => {
    const config = { ...emptyConfig(), layers: [{ id: 'l1', ref: 'cvd', hidden: false }] }
    const pages = settingsPages(spec, config, (layer) => layer.ref.toUpperCase())
    expect(pages.map((page) => [page.id, page.kind, page.name])).toEqual([
      [PANEL_PAGE, 'panel', '主图'],
      ['footprint', 'object', 'Footprint'],
      ['l1', 'layer', 'CVD'],
    ])
    expect(pages[1].sections.map((section) => [section.name, section.fields.length])).toEqual([
      ['显示', 1],
      ['失衡', 2],
    ])
  })

  it('同名的图层从第二个起带序号（两个 RSI、几条提醒）', () => {
    const layers = ['rsi', 'cvd', 'rsi', 'rsi'].map((ref, index) => ({ id: `l${index}`, ref, hidden: false }))
    const pages = settingsPages(spec, { ...emptyConfig(), layers }, (layer) => layer.ref.toUpperCase())
    expect(pages.filter((page) => page.kind === 'layer').map((page) => page.name)).toEqual([
      'RSI',
      'CVD',
      'RSI 2',
      'RSI 3',
    ])
  })

  it('落点：页 id、主页小节 id，找不到回主页', () => {
    const pages = settingsPages(spec, emptyConfig(), (layer) => layer.ref)
    expect(locateSettings(pages, 'footprint')).toEqual({ page: 'footprint' })
    expect(locateSettings(pages, 'style')).toEqual({ page: PANEL_PAGE, section: 'style' })
    expect(locateSettings(pages, 'templates')).toEqual({ page: PANEL_PAGE })
    expect(locateSettings(pages, undefined)).toEqual({ page: PANEL_PAGE })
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
    expect(resetLayerParams({ symbol: 'SIM2USDT.P@sim', style: 'area', color: '#3fa652' }, inputs)).toEqual({
      symbol: 'SIM2USDT.P@sim',
    })
    expect(resetLayerParams({ length: 21 }, '这个图层没有参数')).toEqual({ length: 21 })
  })
})
