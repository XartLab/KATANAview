// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { messages as en } from '../../i18n/locales/en.po'
import { messages as zh } from '../../i18n/locales/zh-CN.po'
import { intervals } from '../analysis/intervals'
import { analysisSpec } from '../analysis/spec'
import { rangeOptions } from '../chart/timeframe/TimeframeRangeBar'
import { stepLabel } from '../chart/replay/replay'
import { chartSpec } from '../chart/spec'
import { customUnits } from '../chart/timeframe/timeframes'
import { watchlistSpec } from '../watchlist/spec'
import { textOf } from '../../i18n/text'
import type { FieldSpec } from './types'
import { timeframes } from './timeframe-presets'

// 带周期名、类别名的静态表不在模块顶层翻译：启动时是中文，切到英文后再读，必须是英文（#1541）。

beforeEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))
afterEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))
const toEnglish = () => i18n.loadAndActivate({ locale: 'en', messages: en })

const optionsOf = (spec: { fields: readonly FieldSpec[] }, key: string) => {
  const field = spec.fields.find((item) => item.key === key)
  if (!field || (field.type !== 'enum' && field.type !== 'multi')) throw new Error(`no enum ${key}`)
  return Object.fromEntries(field.options.map(([id, label]) => [id, textOf(label)]))
}

describe('静态表按读取时的语言翻', () => {
  it('周期预设与分析的周期', () => {
    expect(Object.fromEntries(timeframes()).M5).toBe('5 分钟')
    toEnglish()
    expect(Object.fromEntries(timeframes()).M5).toBe('5 minutes')
    expect(Object.fromEntries(timeframes()).M1).toBe('1 minute')
    expect(Object.fromEntries(intervals()).H1).toBe('1 hour')
  })

  it('图表与分析面板设置里的周期下拉', () => {
    expect(optionsOf(chartSpec, 'timeframe').D).toBe('1 日')
    expect(optionsOf(analysisSpec, 'interval').H1).toBe('1 小时')
    toEnglish()
    expect(optionsOf(chartSpec, 'timeframe').D).toBe('1 day')
    expect(optionsOf(analysisSpec, 'interval').H1).toBe('1 hour')
  })

  it('自定义周期的单位、底栏的区间下拉、回放周期名', () => {
    const unit = () => Object.fromEntries(customUnits()).M
    const range = () => Object.fromEntries(rangeOptions())['1M']
    const zhUnit = unit()
    const zhRange = range()
    toEnglish()
    expect(unit()).not.toBe(zhUnit)
    expect(unit()).toMatch(/^[\x20-\x7e]+$/)
    expect(range()).not.toBe(zhRange)
    expect(range()).toMatch(/^[\x20-\x7e·]+$/)
    expect(stepLabel(5 * 60_000)).toBe('5 minutes')
  })

  it('自选面板的资产类与市场类型筛选', () => {
    const cjk = (map: Record<string, string>) => Object.values(map).filter((text) => /[一-鿿]/.test(text))
    expect(cjk(optionsOf(watchlistSpec, 'assetClass')).length).toBeGreaterThan(1)
    toEnglish()
    // 「全部资产」「全部类型」是还没迁的中文字面量（自选面板的票），其余是翻过的目录项。
    expect(cjk(optionsOf(watchlistSpec, 'assetClass'))).toEqual(['全部资产'])
    expect(cjk(optionsOf(watchlistSpec, 'product'))).toEqual(['全部类型'])
  })
})
