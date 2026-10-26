// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/kind-config.ts 与 SettingsDialog.tsx 的行为改写，
// 取自 28b5ede（2026-10-22）。OpenTrader 没有这份测试：几种工具给出的页与段是照它的表手写的期望。
import { OVERLAY_SPECS, type Drawing, type DrawingKind } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import {
  COORD_MODES,
  LEVEL_KIND_DEFAULTS,
  STYLE_ROWS,
  labelVertDefault,
  sizeOptions,
  styleRowsFor,
  vertAlignFromTitle,
  vertTitle,
} from './kind-config'
import { firstTab, settingsTabs } from './settings-tabs'

const draw = (kind: DrawingKind, extra: Partial<Drawing> = {}) =>
  ({ id: 'a', kind, points: [], style: {}, ...extra }) as unknown as Drawing

describe('settingsTabs', () => {
  it('趋势线：样式、文字、坐标、可见性', () => {
    expect(settingsTabs(draw('trend-line'))).toEqual(['Style', 'Text', 'Coordinates', 'Visibility'])
  })

  it('斐波那契回撤：样式（档位表）、坐标、可见性，没有文字', () => {
    expect(settingsTabs(draw('fib-retracement'))).toEqual(['Style', 'Coordinates', 'Visibility'])
  })

  it('文字、标注、便签：没有样式页，第一页是文字', () => {
    expect(settingsTabs(draw('callout'))).toEqual(['Text', 'Coordinates', 'Visibility'])
    expect(settingsTabs(draw('comment'))).toEqual(['Text', 'Coordinates', 'Visibility'])
    // 文字工具默认不是锚定的；锚定以后坐标页也没有了。
    expect(settingsTabs(draw('text'))).toEqual(['Text', 'Visibility'])
    expect(settingsTabs(draw('comment', { anchored: { x: 0.5, y: 0.5 } }))).toEqual(['Text', 'Visibility'])
  })

  it('有输入的工具把「输入」排在最前', () => {
    expect(settingsTabs(draw('long-position'))).toEqual(['Inputs', 'Style', 'Visibility'])
    expect(settingsTabs(draw('regression-trend'))).toEqual(['Inputs', 'Style', 'Coordinates', 'Visibility'])
    expect(settingsTabs(draw('fixed-range-volume-profile'))).toEqual(['Inputs', 'Style', 'Coordinates', 'Visibility'])
    expect(settingsTabs(draw('ghost-feed'))[0]).toBe('Inputs')
  })

  it('折线、路径、画笔、表格、图片：没有坐标页', () => {
    expect(settingsTabs(draw('polyline'))).toEqual(['Style', 'Visibility'])
    expect(settingsTabs(draw('path'))).toEqual(['Style', 'Visibility'])
    expect(settingsTabs(draw('brush'))).toEqual(['Style', 'Visibility'])
    expect(settingsTabs(draw('table'))).toEqual(['Style', 'Visibility'])
    expect(settingsTabs(draw('image'))).toEqual(['Style', 'Visibility'])
  })

  it('矩形有文字页；锚定的图钉不给坐标页', () => {
    expect(settingsTabs(draw('rectangle'))).toEqual(['Style', 'Text', 'Coordinates', 'Visibility'])
    expect(settingsTabs(draw('pin', { anchored: { x: 0.2, y: 0.4 } }))).toEqual(['Style', 'Text', 'Visibility'])
  })

  it('图标字形有样式页（颜色），表情和贴纸没有', () => {
    const icon = '<svg fill="currentColor"></svg>'
    expect(settingsTabs(draw('font-icon', { glyph: icon }))).toEqual(['Style', 'Visibility'])
    expect(settingsTabs(draw('font-icon', { glyph: '🙂' }))).toEqual(['Visibility'])
  })

  it('每种引擎里的绘图工具都至少有可见性页，没有一种页空了', () => {
    for (const kind of Object.keys(OVERLAY_SPECS) as DrawingKind[]) {
      const tabs = settingsTabs(draw(kind))
      expect(tabs.at(-1)).toBe('Visibility')
      expect(new Set(tabs).size).toBe(tabs.length)
    }
  })
})

describe('firstTab', () => {
  it('指定的页有就落在它上面，没有落在样式页，再没有落在第一页', () => {
    expect(firstTab(['Style', 'Text', 'Visibility'], 'Visibility')).toBe('Visibility')
    expect(firstTab(['Style', 'Text', 'Visibility'], 'Coordinates')).toBe('Style')
    expect(firstTab(['Style', 'Text', 'Visibility'])).toBe('Style')
    expect(firstTab(['Text', 'Visibility'])).toBe('Text')
  })
})

describe('样式页的段', () => {
  it('趋势线：线加两端、延长、中点、价格标签、统计', () => {
    expect(styleRowsFor('trend-line')).toEqual([
      'line+ends:Line',
      'extend',
      'middlePoint',
      'priceLabel:Price labels',
      'stats',
    ])
  })

  it('斐波那契回撤：趋势线、档位表、反向、标签、对数', () => {
    expect(styleRowsFor('fib-retracement')).toEqual(['fibTrendLine', 'levels', 'reverse', 'fibLabels', 'fibLog'])
  })

  it('平行通道只有档位表、延长、背景', () => {
    expect(styleRowsFor('parallel-channel')).toEqual(['levels', 'extend', 'background'])
  })

  it('表里没有的工具默认只给一行「线」', () => {
    expect(styleRowsFor('marker-dot')).toEqual(['line:Line'])
  })

  it('有档位表的工具都有出厂档位，而且给了 levels 段', () => {
    for (const [kind, defaults] of Object.entries(LEVEL_KIND_DEFAULTS)) {
      expect(defaults.length, kind).toBeGreaterThan(0)
      if (kind === 'anchored-vwap') expect(STYLE_ROWS[kind]).toContain('vwapBands')
      else if (kind === 'gann-box') expect(STYLE_ROWS[kind]).toContain('gannBox')
      else if (kind === 'fib-speed-resistance-fan') expect(STYLE_ROWS[kind]).toContain('speedFan')
      else expect(STYLE_ROWS[kind], kind).toContain('levels')
    }
  })

  it('斐波那契回撤出厂档位里有 0.618', () => {
    expect(LEVEL_KIND_DEFAULTS['fib-retracement'].some((level) => level.coeff === 0.618)).toBe(true)
  })
})

describe('坐标页与文字页的表', () => {
  it('坐标行的名字：水平线只有价格，垂直线只有 K 线序号，其余价格加序号', () => {
    expect(COORD_MODES['horizontal-line']).toBe('price')
    expect(COORD_MODES['vertical-line']).toBe('bar')
    expect(COORD_MODES['trend-line']).toBeUndefined()
  })

  it('文字对齐：存的 bottom 叫「上」，top 叫「下」；矩形的 middle 叫「里面」', () => {
    expect(vertTitle('bottom', 'trend-line')).toBe('Top')
    expect(vertTitle('top', 'trend-line')).toBe('Bottom')
    expect(vertTitle('middle', 'trend-line')).toBe('Middle')
    expect(vertTitle('middle', 'rectangle')).toBe('Inside')
    expect(vertAlignFromTitle('Top')).toBe('bottom')
    expect(vertAlignFromTitle('Bottom')).toBe('top')
    expect(vertAlignFromTitle('Middle')).toBe('middle')
    expect(vertAlignFromTitle('Inside')).toBe('middle')
  })

  it('各工具没存对齐时的出厂值', () => {
    expect(labelVertDefault('horizontal-line')).toBe('middle')
    expect(labelVertDefault('rectangle')).toBe('middle')
    expect(labelVertDefault('horizontal-ray')).toBe('top')
    expect(labelVertDefault('trend-line')).toBe('bottom')
  })

  it('字号列表补上当前值并排好', () => {
    expect(sizeOptions(['10', '12', '14'], '12')).toEqual(['10', '12', '14'])
    expect(sizeOptions(['10', '12', '14'], '8')).toEqual(['8', '10', '12', '14'])
    expect(sizeOptions(['10', '12', '14'], '22')).toEqual(['10', '12', '14', '22'])
  })
})
