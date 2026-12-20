// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { AxisLabelMode, ChartOptions } from '@katanaview/chart'
import type { FieldSpec } from '../../kit/types'
import { BID_ASK_COLOR_HINT } from '../shared'
import type { Text } from '../../../i18n/text'

// 设置 › 价格轴里「指标和财务数据」「高点和低点」「Bid 和 Ask」三项：照 TradingView 的 Chart settings › 坐标和线条（对齐表 docs/parity/tradingview.md
// 第 4 节第 26 行、第 5 节第 16 行）。形状来自 2026-10-15 在 cn.tradingview.com 的实测（#294 的评论）：
// - 指标和财务数据：一个多选下拉；
// - 高点和低点：「值」加一个颜色；
// - Bid 和 Ask：触发器写「隐藏」，加 Bid、Ask 两个颜色。
// 帮助中心 Chart settings 页 2026-10-16 没能打开（权限被拒），下拉里有哪几项没有读到官方文字，以下几处待核对：
// - 「指标和财务数据」的「名称」：第三方券商（Tradeify）转述 TradingView 设置的帮助页写「Scales：改坐标，加价格标签（品种名、指标名……）」
//   （https://intercom.help/tradeify/en/articles/12220442-chart-settings ，2026-10-16 读），所以指标名标签是有的；
//   TradingView 自己的帮助页与 Charting Library 的 Labels on the scale 一节都没读到（权限被拒），下拉里叫不叫「名称」、名字怎么写待核对；
// - 「高点和低点」「Bid 和 Ask」有没有「线形图」：实测高点和低点只看到「值」，Bid 和 Ask 的博客（2020，2026-10-16 读）说标签与线各自能开
//   （https://www.tradingview.com/blog/en/display-bid-ask-labels-and-levels-19761 ），这里两项都保留「线形图」（现有的横线不删），线形图选项待核对。
// 都是多选下拉：一个都没选写「隐藏」。旧的 axisHighLow / axisBidAsk（关 / 标签 / 线 / 两者）不再认，按默认读，不保留兼容层。

/** 价格轴上的标签（值）与横线（线形图）两个部分。 */
export const VALUE_LINE_PARTS = [
  ['value', msg`值`],
  ['line', msg`线形图`],
] as const satisfies readonly (readonly [string, Text])[]
export type ValueLinePart = (typeof VALUE_LINE_PARTS)[number][0]

/** 勾了「值」「线形图」中的哪几项（不是列表，设置里没有，都当没勾）。 */
export function valueLineParts(chosen: unknown): Record<ValueLinePart, boolean> {
  const list = Array.isArray(chosen) ? chosen : []
  return { value: list.includes('value'), line: list.includes('line') }
}

/** 勾了「值」「线形图」凑成引擎的 off / label / line / both。 */
export function valueLineMode(chosen: unknown): AxisLabelMode {
  const { value, line } = valueLineParts(chosen)
  return value && line ? 'both' : value ? 'label' : line ? 'line' : 'off'
}

/** 设置里「高点和低点」「Bid 和 Ask」对应的引擎选项。 */
export const highLowShown = (settings: Record<string, unknown>): AxisLabelMode => valueLineMode(settings.highLow)
export const bidAskShown = (settings: Record<string, unknown>): AxisLabelMode => valueLineMode(settings.bidAsk)

/** 指标和财务数据的两个部分：价格轴上写指标名的标签、写指标最新值的标签。 */
export const STUDY_LABEL_PARTS = [
  ['name', msg`名称`],
  ['value', msg`值`],
] as const satisfies readonly (readonly [string, Text])[]
export type StudyLabelPart = (typeof STUDY_LABEL_PARTS)[number][0]
/** 出厂：只写值（跟加这项设置之前图上画的一样）。 */
const DEFAULT_STUDY_LABELS: readonly StudyLabelPart[] = ['value']

/** 设置里「指标和财务数据」勾了哪几部分（设置里没有、不是列表按默认）。 */
export function studyLabelParts(settings: Record<string, unknown>): Record<StudyLabelPart, boolean> {
  const chosen = Array.isArray(settings.studyLabels) ? settings.studyLabels : DEFAULT_STUDY_LABELS
  return { name: chosen.includes('name'), value: chosen.includes('value') }
}

export const studyLabelsShown = (settings: Record<string, unknown>): ChartOptions['studyLabels'] =>
  studyLabelParts(settings)

/** 高点和低点的颜色：留空最高用涨色、最低用跌色（跟加这项之前一样）。 */
export const highLowColor = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null

/** 设置 › 价格轴：指标和财务数据。 */
export const studyLabelFields: FieldSpec[] = [
  {
    key: 'studyLabels',
    label: msg`指标和财务数据`,
    tab: 'priceAxis',
    type: 'multi',
    default: [...DEFAULT_STUDY_LABELS],
    options: STUDY_LABEL_PARTS,
    dropdown: { empty: msg`隐藏` },
    tip: msg`名称：价格轴上写指标名（跟「值」一起勾写在值标签的左边，只勾名称就是一块只写指标名的标签）；值：指标各条线最新一根的值。都不选就是隐藏`,
  },
]

/** 设置 › 价格轴：高点和低点（可见范围的最高、最低价）加颜色。 */
export const highLowFields: FieldSpec[] = [
  {
    key: 'highLow',
    label: msg`高点和低点`,
    tab: 'priceAxis',
    type: 'multi',
    default: [],
    options: VALUE_LINE_PARTS,
    dropdown: { empty: msg`隐藏` },
    tip: msg`可见范围的最高价和最低价：值是价格轴上带「最高」「最低」的标签，线形图是横线，都不选就是隐藏`,
  },
  {
    key: 'highLowColor',
    label: msg`高点和低点颜色`,
    tab: 'priceAxis',
    type: 'color',
    default: '',
    tip: msg`最高、最低的线和标签的颜色；留空最高用上涨色、最低用下跌色`,
  },
]

/** 设置 › 价格轴：Bid 和 Ask（实时盘口的最优买价、卖价）加两个颜色。 */
export const bidAskFields: FieldSpec[] = [
  {
    key: 'bidAsk',
    label: msg`Bid 和 Ask`,
    tab: 'priceAxis',
    type: 'multi',
    default: [],
    options: VALUE_LINE_PARTS,
    dropdown: { empty: msg`隐藏` },
    tip: msg`实时订单簿的最优买价（Bid）、卖价（Ask）：值是价格轴上的标签，线形图是横线，都不选就是隐藏；没有订单簿（数据源没提供、断线）时不画`,
  },
  { key: 'bidColor', label: msg`Bid 颜色`, tab: 'priceAxis', type: 'color', default: '', tip: BID_ASK_COLOR_HINT },
  { key: 'askColor', label: msg`Ask 颜色`, tab: 'priceAxis', type: 'color', default: '', tip: BID_ASK_COLOR_HINT },
]
