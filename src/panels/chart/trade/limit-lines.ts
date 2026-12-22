// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { PriceLine, PriceLineInput } from '@katanaview/chart'
import { limitPrices, rulesFor } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'
import type { Text } from '../../../i18n/text'

// 图上的涨停价线、跌停价线（#458，照 TradingView 设置 › 价格轴 的「前一天收盘」那类价线：值是价格轴标签，线形图是横线，多选加颜色）。
// 价：交易规则（rulesFor）的涨跌幅 ×（1 ± 幅度），按最小变动价位取整（limitPrices），基准是行情里交易所给的昨收（Quote24h.prevClose：
// 除权除息日是除权（息）参考价、新股首日是发行价），不从 K 线推。品种没有涨跌停规则、新股不设涨跌幅的那几天、行情没给昨收都不画。
// 画法同 alert-lines.ts：chart.createPriceLine，图表包不用改。

/** 图上涨跌停线的 id 前缀。 */
export const LIMIT_LINE = 'limit:'

export const LIMIT_LINE_PARTS = [
  ['value', msg`值`],
  ['line', msg`线形图`],
] as const satisfies readonly (readonly [string, Text])[]

/** 设置里勾了哪几部分；没有、不是列表都是隐藏（默认隐藏，同「前一天收盘」）。 */
export function limitLinesShown(settings: Record<string, unknown>): { value: boolean; line: boolean } {
  const chosen = Array.isArray(settings.limitLines) ? settings.limitLines : []
  return { value: chosen.includes('value'), line: chosen.includes('line') }
}

/** 涨停价、跌停价；品种没有涨跌停规则（加密货币等）、当下不设涨跌幅、没有昨收时是 null。time 是取规则的时刻。 */
export function limitLevels(
  instrument: Instrument | null | undefined,
  prevClose: number | undefined,
  time: number,
): { up: number; down: number } | null {
  if (!instrument || prevClose === undefined) return null
  const rules = rulesFor(instrument, time)
  return rules && limitPrices(rules, prevClose, rules.tickSize ?? instrument.tickSize)
}

export type LimitLines = { up: PriceLine; down: PriceLine }

/** 跟设置和价对上：不该画就摘掉，该画的建一次、之后只改价和样子。返回现在图上的线（没有是 null）。 */
export function syncLimitLines(
  current: LimitLines | null,
  chart: { createPriceLine(input: PriceLineInput): PriceLine },
  levels: { up: number; down: number } | null,
  shown: { value: boolean; line: boolean },
  colors: { up: string; down: string },
): LimitLines | null {
  if (!levels || (!shown.value && !shown.line)) {
    current?.up.remove()
    current?.down.remove()
    return null
  }
  const look = (side: 'up' | 'down') => ({
    price: levels[side],
    title: side === 'up' ? t`涨停` : t`跌停`,
    color: colors[side],
    lineVisible: shown.line,
    axisLabelVisible: shown.value,
  })
  if (current) {
    for (const side of ['up', 'down'] as const) current[side].applyOptions(look(side))
    return current
  }
  return {
    up: chart.createPriceLine({ ...look('up'), lineStyle: 'dashed', id: `${LIMIT_LINE}up` }),
    down: chart.createPriceLine({ ...look('down'), lineStyle: 'dashed', id: `${LIMIT_LINE}down` }),
  }
}
