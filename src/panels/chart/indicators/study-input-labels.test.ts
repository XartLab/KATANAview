// SPDX-License-Identifier: AGPL-3.0-only
import { PINE_CATALOG, sourceOptions, STUDIES, studyDef, studyPlotTitle, studyShortName } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import { chartLabel } from '../chart-labels'
import { studyLabel, studyLabelIds } from './study-input-labels'
import { layerInputs, studyLabelParts } from './studies'

// 图表包指标的输入标签等文字（#1544，规格 #1537 第 6 条）：包里只有英文默认，中文由应用按 `study.<指标>.input.<键>` 等 id 给。
// TradingView 内置指标（PINE_CATALOG）的输入标签本来就是上游的英文，不在这里。

const CJK = /[㐀-鿿]/
const PINE_IDS = new Set(PINE_CATALOG.map((item) => item.id))
const OWN = STUDIES.filter((def) => !PINE_IDS.has(def.id))
/** 带一个小写单词（三个字母以上）的英文才需要翻译：SMA、RMA、ADX 这类缩写两种语言一样。 */
const NEEDS_TRANSLATION = /[a-z]{3,}/
/** 两种语言写法一样的名字与术语。 */
const SAME_IN_BOTH = new Set([
  'Delta',
  'Bars Pattern',
  'Ichimoku',
  'Stoch %ile',
  'BlockMA',
  'MA Channel',
  'MA Hamming',
  'MA Multiple',
])

describe('指标输入标签', () => {
  it('搬过的指标里，包里每个英文的输入标签、下拉选项、图例短名，应用侧都有一条', () => {
    // 搬过的指标 = 应用侧至少有一条的指标；两种语言写法一样的缩写与术语（SMA、RMA、Delta……）不用给。
    const done = new Set(studyLabelIds().map((id) => id.split('.')[1]))
    const missing: string[] = []
    const need = (id: string, text: string) => {
      if (CJK.test(text) || !NEEDS_TRANSLATION.test(text) || SAME_IN_BOTH.has(text)) return
      if (studyLabel(id) === undefined) missing.push(id)
    }
    for (const def of OWN.filter((item) => done.has(item.id))) {
      need(`study.${def.id}.short`, def.short)
      for (const [key, text] of def.notes ?? []) need(`study.${def.id}.text.${key}`, text)
      for (const input of def.inputs) {
        need(`study.${def.id}.input.${input.key}`, input.label)
        if (input.type === 'enum')
          for (const [value, text] of input.options) need(`study.${def.id}.input.${input.key}.option.${value}`, text)
      }
    }
    expect(missing).toEqual([])
  })

  it('应用侧每一条都对得上包里的输入、下拉选项、图例短名或一条线，没有留着的旧条目', () => {
    // 键里可能带点（如 level1.618），按指标 id 前缀认是哪个指标，剩下的按 input / option 解析。
    const stale = studyLabelIds().filter((id) => {
      if (id.startsWith('study.source.')) return false
      const def = STUDIES.filter((item) => id.startsWith(`study.${item.id}.`)).sort(
        (a, b) => b.id.length - a.id.length,
      )[0]
      if (!def) return true
      const rest = id.slice(`study.${def.id}.`.length)
      if (rest === 'short' || rest.startsWith('plot.')) return false
      // 线上写的字（text.<时段>）：与同一个下拉的选项对得上，最大价位线上的时段字。
      if (rest.startsWith('text.')) {
        // 读数旁的说明（StudyDef.notes）。
        if (def.notes?.some(([key]) => rest === `text.${key}`)) return false
        const period = def.inputs.find((item) => item.key === 'period')
        return !(period?.type === 'enum' && period.options.some(([option]) => option === rest.slice('text.'.length)))
      }
      if (!rest.startsWith('input.')) return true
      const body = rest.slice('input.'.length)
      const input = def.inputs.find((item) => body === item.key || body.startsWith(`${item.key}.option.`))
      if (!input) return true
      if (body === input.key) return false
      const value = body.slice(`${input.key}.option.`.length)
      return input.type !== 'enum' || !input.options.some(([option]) => option === value)
    })
    expect(stale).toEqual([])
  })

  it('已经搬完的指标，包里的输入标签、下拉选项、图例短名没有中文', () => {
    for (const id of [
      'rsi',
      'macd',
      'volume',
      'ichimoku',
      'speed-of-tape',
      'big-trades',
      'daily-lines',
      'bars-pattern',
    ]) {
      const def = studyDef(id)!
      expect(CJK.test(def.title + def.short), id).toBe(false)
      for (const input of def.inputs) {
        expect(CJK.test(input.label), `${id}.${input.key}`).toBe(false)
        if (input.type === 'enum')
          for (const [, text] of input.options) expect(CJK.test(text), `${id}.${input.key}`).toBe(false)
      }
    }
  })

  it('中文界面显示中文，切到英文后显示包里的英文默认', async () => {
    const layer = { id: 'l1', ref: 'macd' } as Parameters<typeof layerInputs>[0]
    const labels = () =>
      (layerInputs(layer) as Exclude<ReturnType<typeof layerInputs>, string>).map((input) => input.label)
    expect(labels().slice(0, 3)).toEqual(['快线', '慢线', '信号线'])
    expect(studyLabelParts(studyDef('speed-of-tape')!, undefined).name).toBe('成交速度')
    await activateLocale('en')
    try {
      expect(labels().slice(0, 3)).toEqual(['Fast length', 'Slow length', 'Signal length'])
      expect(studyLabelParts(studyDef('speed-of-tape')!, undefined).name).toBe('Speed of Tape')
      // 下拉选项的文字也跟着换（图例上写的是选项的文字）。
      expect(chartLabel('study.big-trades.input.mode.option.cumulative')).toBe('Cumulative (buys and sells together)')
    } finally {
      await activateLocale('zh-CN')
    }
    expect(chartLabel('study.big-trades.input.mode.option.cumulative')).toBe('合并（买卖合在一起）')
    expect(studyShortName(chartLabel, studyDef('volume-spike')!)).toBe('量异动')
  })

  it('价格来源（收盘、开盘……）与成交量过滤的选项：中文显示中文，切到英文显示英文', async () => {
    expect(sourceOptions(chartLabel)[0]).toEqual(['close', '收盘'])
    expect(chartLabel('study.bars-volume-filter.input.type.option.volume')).toBe('成交量')
    await activateLocale('en')
    try {
      expect(sourceOptions(chartLabel)[0]).toEqual(['close', 'Close'])
      expect(sourceOptions(chartLabel)[4]).toEqual(['hl2', 'HL2'])
      expect(chartLabel('study.bars-volume-filter.input.type.option.volume')).toBe('Volume')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('线的名字里随参数变的值填进 ICU 占位符', async () => {
    const plot: Parameters<typeof studyPlotTitle>[2] = {
      key: 'short1',
      title: 'Short 3',
      kind: 'line',
      values: [],
      color: '#000',
      titleValues: { n: 3 },
    }
    expect(studyPlotTitle(chartLabel, 'gmma', plot)).toBe('短期 3')
    await activateLocale('en')
    try {
      expect(studyPlotTitle(chartLabel, 'gmma', plot)).toBe('Short 3')
    } finally {
      await activateLocale('zh-CN')
    }
    // 宿主没给的线名用包里的默认。
    expect(studyPlotTitle(chartLabel, 'no-such-study', plot)).toBe('Short 3')
  })
})
