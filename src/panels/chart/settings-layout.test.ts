// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import '../../i18n/test-locale'
import { textOf } from '../../i18n/text'
import { emptyConfig } from '../kit/config'
import { settingsObjects, settingsSegments, visibleFields } from '../kit/settings-model'
import { HIDDEN_TABS, chartStyleGroupTitle } from './settings-layout'
import { chartSpec } from './spec'

// 图表设置窗的版面（#1745）：分类、说明、色块配对、随图表类型出现的几组。

const CATEGORIES = [
  'symbol',
  'statusLine',
  'scales',
  'canvas',
  'trading',
  'alerts',
  'events',
  'footprint',
  'tpo',
  'orderFlow',
  'drawing',
]
const panel = () => settingsObjects(chartSpec, emptyConfig(), () => '')[0]
const field = (key: string) => {
  const found = chartSpec.fields.find((item) => item.key === key)
  if (!found) throw new Error(`没有字段 ${key}`)
  return found
}

describe('图表设置的分类', () => {
  it('十一个分类，分成三段，没有「面板」「来源」这两页', () => {
    expect(chartSpec.tabs.map(([id]) => id)).toEqual(CATEGORIES)
    const segments = settingsSegments(chartSpec, panel().tabs)
    expect(segments.map((segment) => segment.tabs.map((tab) => tab.id))).toEqual([
      CATEGORIES.slice(0, 7),
      CATEGORIES.slice(7, 10),
      ['drawing'],
    ])
    const names = panel().tabs.map((tab) => tab.name)
    expect(names).not.toContain('面板')
    expect(names).not.toContain('来源')
  })

  it('每个字段不是落在这十一个分类里，就是在设置窗里不列的几项（周期、最大化的窗格、收藏的图表类型）', () => {
    for (const item of chartSpec.fields)
      expect([...CATEGORIES, ...HIDDEN_TABS], `${item.key} 在 ${item.tab}`).toContain(item.tab)
  })

  it('图表的每个字段都写了一句说明，设置窗底部的说明区靠它', () => {
    const missing = chartSpec.fields
      .filter((item) => !HIDDEN_TABS.includes(item.tab) && !item.tip)
      .map((item) => item.key)
    expect(missing).toEqual([])
    // 说明取代了行内灰字：不再两处重复写。
    expect(chartSpec.fields.filter((item) => item.hint).map((item) => item.key)).toEqual([])
  })

  it('TPO 里两项改了名：「显示方式」「轮廓周期」', () => {
    expect(textOf(field('tpoDisplay').label)).toBe('显示方式')
    expect(textOf(field('tpoPeriod').label)).toBe('轮廓周期')
  })
})

describe('品种页随图表类型出现的几组', () => {
  const shown = (chartType: string) =>
    visibleFields(
      chartSpec.fields.filter((item) => item.tab === 'symbol'),
      { chartType },
    ).map((item) => item.key)

  it('蜡烛图有实体、边框、影线；线图只出线的样式；基线与美国线各出各的', () => {
    expect(shown('candles')).toEqual(expect.arrayContaining(['upBody', 'upBorder', 'upWick']))
    expect(shown('candles')).not.toContain('lineChartColor')
    expect(shown('line')).toEqual(expect.arrayContaining(['lineChartColor', 'lineChartWidth']))
    expect(shown('line')).not.toContain('upBody')
    expect(shown('baseline')).toContain('baselineUpColor')
    expect(shown('baseline')).not.toContain('lineChartColor')
    expect(shown('bars')).toEqual(expect.arrayContaining(['barsWidth', 'barsDoji', 'upBody']))
    expect(shown('bars')).not.toContain('upBorder')
  })

  it('这几组的组名是当前图表类型的名字，别的组不改名', () => {
    expect(chartStyleGroupTitle('线类样式', { chartType: 'line' })).toBe('线')
    expect(chartStyleGroupTitle('K 线样式', { chartType: 'candles' })).toBe('蜡烛')
    expect(chartStyleGroupTitle('网格', { chartType: 'line' })).toBeUndefined()
  })
})

describe('色块配对', () => {
  it('实体、边框、影线、基线、成交量、Bid / Ask 各合成一行两个色块', () => {
    const pairs = Object.fromEntries(
      chartSpec.fields.filter((item) => item.pairedWith).map((item) => [item.key, item.pairedWith]),
    )
    expect(pairs).toEqual({
      upBody: 'downBody',
      upBorder: 'downBorder',
      upWick: 'downWick',
      baselineUpColor: 'baselineDownColor',
      volumeUpColor: 'volumeDownColor',
      bidColor: 'askColor',
    })
    for (const partner of Object.values(pairs)) expect(chartSpec.fields.map((item) => item.key)).toContain(partner)
  })
})

describe('提醒页', () => {
  it('两项是个人偏好，不存进图表配置', () => {
    const keys = chartSpec.fields.filter((item) => item.tab === 'alerts')
    expect(keys.map((item) => [item.key, item.pref])).toEqual([
      ['alertOnlyActive', 'alertOnlyActive'],
      ['alertAutoHide', 'alertAutoHide'],
    ])
    expect(chartSpec.placeholderTabs).toEqual(['events'])
  })
})
