// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { callName } from './binding'
import type { AnalysisDefinition } from './definition'

// 按品种所在的市场换词（#2271 第 4 条）：行情的 change24h 在加密货币上是滚动 24 小时的涨跌，在 A 股上是今天（相对昨收）的涨跌，
// A 股品种上写「24 小时涨跌」是加密货币的词。工具定义里读数的名字是写死的，所以在面板拿到定义之后、交给渲染之前按市场换一遍。
// 只换内置工具里那个名字（定义是 Agent 或我的工具的，写的是它们自己的话，名字不是这一句就不动）。
// 图表头的价格块（panels/chart/hud/header-quote.ts）没有按市场换词的规则，那里的「24 小时涨跌」提示不在这里改。

export type WordMarket = 'cn' | 'general'

const reads24h = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  const { args } = value as { args?: { field?: unknown } }
  return callName(value) === 'quote' && args?.field === 'change24h'
}

/**
 * 换了词的定义：A 股语境里，读行情 change24h 的读数、名字是「24 小时涨跌」的，改叫「今日涨跌」。
 * 没有要换的就原样返回同一个对象（面板的 effect 按引用判断要不要重建）。
 */
export function marketWords(definition: AnalysisDefinition, market: WordMarket): AnalysisDefinition {
  if (market !== 'cn') return definition
  const from = t`24 小时涨跌`
  const to = t`今日涨跌`
  let changed = false
  const components = definition.components.map((item) => {
    if (item.component !== 'Readout' || item.label !== from || !reads24h(item.value)) return item
    changed = true
    return { ...item, label: to }
  })
  return changed ? { ...definition, components } : definition
}
