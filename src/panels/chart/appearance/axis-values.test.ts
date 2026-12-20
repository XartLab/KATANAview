// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { textOf } from '../../../i18n/text'
import { emptyConfig, resolveSettings } from '../../kit/config'
import { settingsObjects } from '../../kit/settings/settings-model'
import {
  bidAskFields,
  bidAskShown,
  highLowColor,
  highLowFields,
  highLowShown,
  STUDY_LABEL_PARTS,
  studyLabelFields,
  studyLabelParts,
  studyLabelsShown,
  VALUE_LINE_PARTS,
  valueLineMode,
} from './axis-values'
import { chartSpec } from '../spec'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const defaults = resolveSettings(chartSpec, {})
const field = (key: string) => chartSpec.fields.find((item) => item.key === key)

describe('指标和财务数据', () => {
  it('是「名称 / 值」多选下拉（照 TradingView），默认只勾值，一个都没选写「隐藏」', () => {
    expect(field('studyLabels')).toMatchObject({
      label: { message: '指标和财务数据' },
      type: 'multi',
      default: ['value'],
      dropdown: { empty: { message: '隐藏' } },
      options: [
        ['name', { message: '名称' }],
        ['value', { message: '值' }],
      ],
    })
    expect(STUDY_LABEL_PARTS.map(([id]) => id)).toEqual(['name', 'value'])
    expect(studyLabelFields.map((item) => item.key)).toEqual(['studyLabels'])
  })

  it('→ 引擎：默认只写值（跟以前一样）；设置里没有按默认；列表里认不得的项丢掉', () => {
    expect(studyLabelsShown(defaults)).toEqual({ name: false, value: true })
    expect(studyLabelsShown({})).toEqual({ name: false, value: true })
    const shown = (studyLabels: unknown) => studyLabelsShown({ studyLabels })
    expect(shown(['name', 'value'])).toEqual({ name: true, value: true })
    expect(shown(['name'])).toEqual({ name: true, value: false })
    expect(shown([])).toEqual({ name: false, value: false })
    expect(shown(['bogus'])).toEqual({ name: false, value: false })
    expect(studyLabelParts({ studyLabels: 'value' })).toEqual({ name: false, value: true })
  })
})

describe('高点和低点 / Bid 和 Ask', () => {
  it('都是「值 / 线形图」多选下拉，默认什么都不选写「隐藏」；旧的 axisHighLow / axisBidAsk 不再是设置项，旧存档按默认读', () => {
    for (const [key, label] of [
      ['highLow', '高点和低点'],
      ['bidAsk', 'Bid 和 Ask'],
    ] as const) {
      expect(field(key)).toMatchObject({
        label: { message: label },
        type: 'multi',
        default: [],
        dropdown: { empty: { message: '隐藏' } },
        options: [
          ['value', { message: '值' }],
          ['line', { message: '线形图' }],
        ],
      })
    }
    expect(VALUE_LINE_PARTS.map(([id]) => id)).toEqual(['value', 'line'])
    expect(chartSpec.fields.some((item) => item.key === 'axisHighLow' || item.key === 'axisBidAsk')).toBe(false)
    expect(resolveSettings(chartSpec, { axisHighLow: 'both', axisBidAsk: 'both' })).toEqual(defaults)
    expect('axisHighLow' in defaults || 'axisBidAsk' in defaults).toBe(false)
  })

  it('颜色：高点和低点一个色（留空涨跌色）；Bid、Ask 各一个', () => {
    expect(highLowFields.map((item) => item.key)).toEqual(['highLow', 'highLowColor'])
    expect(bidAskFields.map((item) => item.key)).toEqual(['bidAsk', 'bidColor', 'askColor'])
    expect(bidAskFields.map((item) => textOf(item.label))).toEqual(['Bid 和 Ask', 'Bid 颜色', 'Ask 颜色'])
    expect(highLowColor(defaults.highLowColor)).toBeNull()
    expect(highLowColor('#336699')).toBe('#336699')
    expect(highLowColor('  ')).toBeNull()
    expect(highLowColor(undefined)).toBeNull()
  })

  it('→ 引擎：值是标签，线形图是横线，两个都勾才是 both；默认、不是列表都当隐藏', () => {
    expect(highLowShown(defaults)).toBe('off')
    expect(bidAskShown(defaults)).toBe('off')
    expect(highLowShown({})).toBe('off')
    expect(valueLineMode(['value'])).toBe('label')
    expect(valueLineMode(['line'])).toBe('line')
    expect(valueLineMode(['value', 'line'])).toBe('both')
    expect(valueLineMode(['bogus'])).toBe('off')
    expect(valueLineMode('both')).toBe('off')
    expect(highLowShown({ highLow: ['line'] })).toBe('line')
    expect(bidAskShown({ bidAsk: ['value'] })).toBe('label')
  })

  it('这几项都在设置 › 价格轴页签，指标和财务数据、高点和低点、Bid 和 Ask 依次排在前一天收盘颜色后面，倒计时前面', () => {
    const axis = settingsObjects(chartSpec, emptyConfig(), () => '')[0]
      .tabs.find((tab) => tab.id === 'priceAxis')!
      .groups.flatMap((group) => group.fields)
      .map((item) => item.key)
    const from = axis.indexOf('prevCloseColor')
    expect(axis.slice(from + 1, from + 8)).toEqual([
      'studyLabels',
      'highLow',
      'highLowColor',
      'bidAsk',
      'bidColor',
      'askColor',
      'axisCountdown',
    ])
  })
})
