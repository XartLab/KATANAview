// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import type { AnalysisDefinition } from './definition'
import { marketWords } from './market-words'
import { builtInTool } from './tools'

// A 股上的「24 小时涨跌」改叫「今日涨跌」（#2271 第 4 条）。

beforeAll(() => activateLocale('zh-CN'))

const labelOf = (definition: AnalysisDefinition, id: string) =>
  definition.components.find((item) => item.id === id)?.label

describe('marketWords', () => {
  const definition = builtInTool('returns-volatility').definition!

  it('内置的「收益与波动」里读 change24h 的那一格：A 股写「今日涨跌」，别的市场不动', () => {
    expect(labelOf(definition, 'day')).toBe('24 小时涨跌')
    expect(labelOf(marketWords(definition, 'cn'), 'day')).toBe('今日涨跌')
    expect(marketWords(definition, 'general')).toBe(definition)
  })

  it('别的读数一个字不动，原定义也不被改', () => {
    const worded = marketWords(definition, 'cn')
    for (const id of ['last', 'range', 'vol', 'dd']) expect(labelOf(worded, id)).toBe(labelOf(definition, id))
    expect(labelOf(definition, 'day')).toBe('24 小时涨跌')
  })

  it('名字不是这一句、或读的不是 change24h（Agent 与我的工具自己的话）：不动，返回同一个对象', () => {
    const own: AnalysisDefinition = {
      title: 'x',
      components: [
        { id: 'a', component: 'Readout', label: '我的涨跌', value: { '@call': 'quote', args: { field: 'change24h' } } },
        { id: 'b', component: 'Readout', label: '24 小时涨跌', value: { '@call': 'quote', args: { field: 'last' } } },
      ],
    }
    expect(marketWords(own, 'cn')).toBe(own)
  })
})
