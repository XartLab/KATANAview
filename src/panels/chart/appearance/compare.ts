// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { ADDED_SERIES_TYPES, type AddedSeriesType, type ScaleSide } from '@katanaview/chart'
import type { Layer, LayerInput, LayerParams, PanelAction } from '../../kit/types'
import type { Text } from '../../../i18n/text'

// 比较 / 添加品种（#146）：比较的品种是图表的一个图层（ref 'compare'，参数里存品种、坐标轴、样式、颜色），跟指标一样存进工作区、
// 在图例里显示、隐藏、移除、打开设置；照 TradingView Charting Library 里比较、叠加是一种指标（Compare / Overlay study）。
// 画法与数据接到引擎的 addSeries（#143）、副价格轴（#144，主价格轴另一边的那条）、attachDatafeed 的 series（#145）。

export const COMPARE_REF = 'compare'

/**
 * 品种搜索左栏「图表对比」照 OpenMarket 的四个选项：相同百分比坐标轴（放主图价格轴，价格轴切成百分比）、新价格坐标轴、
 * 新面板（主图下面新开一个副图，#153）。
 */
export type CompareScale = 'percent' | 'scale' | 'pane'
/**
 * 图层存的是放在哪（照 TradingView 比较品种设置里的「Move to」）：主图价格轴、新价格坐标轴、新面板（主图下面的新副图）。
 * 价格轴是不是百分比是主图的设置，不归比较品种管。
 */
export const COMPARE_AXES = [
  ['main', msg`主图价格轴`],
  ['new', msg`新价格坐标轴`],
  ['pane', msg`新面板`],
] as const
export const COMPARE_STYLES = [
  ['line', msg`线`],
  ['area', msg`面积`],
  ['candles', msg`蜡烛`],
  ['bars', msg`美国线`],
] as const satisfies readonly (readonly [AddedSeriesType, Text])[]

/**
 * 比较的品种按加的先后取系列色：主序列的线是第 1 色（橙），比较的从第 2 色起（蓝、绿、紫、赭、青、玫红），
 * 照 @katana-ui/tokens 的 tokens.json 的系列色固定顺序分配、永不循环，第 7 个起都是「其他」色。
 */
export const COMPARE_COLORS = [
  '--series-2',
  '--series-3',
  '--series-4',
  '--series-5',
  '--series-6',
  '--series-7',
] as const
export const COMPARE_OTHER = '--series-other'
export const compareColorToken = (index: number) => COMPARE_COLORS[index] ?? COMPARE_OTHER

/**
 * 颜色的默认值：第 2 色，tokens.css 的 --series-2。没存颜色的（设置里恢复默认、Agent 加时没写）就是它，跟别的参数一样；
 * 品种搜索加的按先后取好颜色存下。
 */
const DEFAULT_COLOR = '#3c86d8'
const HEX = /^#[0-9a-f]{6}$/i

/** 设置窗的参数表：品种在搜索里选，这里只改坐标轴、样式、颜色。 */
export const COMPARE_INPUTS: readonly LayerInput[] = [
  {
    key: 'axis',
    label: msg({ message: '坐标轴', context: '比较' }),
    type: 'enum',
    default: 'main',
    options: COMPARE_AXES,
  },
  { key: 'style', label: msg`样式`, type: 'enum', default: 'line', options: COMPARE_STYLES },
  { key: 'color', label: msg`颜色`, type: 'color', default: DEFAULT_COLOR },
]

export const isCompare = (layer: Layer) => layer.ref === COMPARE_REF

/**
 * 在品种搜索里选了「相同百分比坐标轴」或「新价格坐标轴」：加一个比较图层（颜色按先后取好存下，是默认色的不存），
 * 选相同百分比坐标轴时价格轴切成百分比（TradingView 帮助：加了比较品种后「the vertical axis will change from price to percentage」）。
 * color：按这是第几个比较品种取好的颜色（#rrggbb）。
 */
export function compareActions(symbol: string, scale: CompareScale, color: string): PanelAction[] {
  const params: LayerParams = { symbol }
  if (color.toLowerCase() !== DEFAULT_COLOR) params.color = color
  if (scale === 'scale') params.axis = 'new'
  if (scale === 'pane') params.axis = 'pane'
  const add: PanelAction = { type: 'addLayer', ref: COMPARE_REF, params }
  return scale === 'percent' ? [add, { type: 'set', key: 'priceScale', value: 'percent' }] : [add]
}

/**
 * 一个比较品种在图上怎么画。priceScaleId 是引擎里价格轴的 id，id 指的是边（见 SeriesOptions.priceScaleId）：
 * 主图价格轴是它所在的那一边，新价格坐标轴第一个在主价格轴的另一边，后面的各自一条叠加轴。
 */
export type CompareView = {
  id: string
  symbol: string
  style: AddedSeriesType
  color: string
  priceScaleId: string
  /** 放进的副图（窗格 id，就是图层 id）；画在主图上是 null。 */
  pane: string | null
  hidden: boolean
}

/**
 * 图层 → 图上的比较品种（按图层的先后）。side：主价格轴放在哪一边（设置 priceScaleSide，默认右）。没存的、存的值不合法的按默认
 * （跟设置窗读参数一样）；没写品种的不画。
 */
export function compareViews(layers: readonly Layer[], side: ScaleSide = 'right'): CompareView[] {
  const other = side === 'right' ? 'left' : 'right'
  let second = false
  return layers.filter(isCompare).flatMap((layer): CompareView[] => {
    const params = layer.params ?? {}
    if (typeof params.symbol !== 'string' || params.symbol === '') return []
    const style = ADDED_SERIES_TYPES.includes(params.style as AddedSeriesType)
      ? (params.style as AddedSeriesType)
      : 'line'
    let priceScaleId: string = side
    if (params.axis === 'new') {
      priceScaleId = second ? `compare-${layer.id}` : other
      second = true
    }
    return [
      {
        id: layer.id,
        symbol: params.symbol,
        style,
        color: typeof params.color === 'string' && HEX.test(params.color) ? params.color : DEFAULT_COLOR,
        priceScaleId,
        pane: params.axis === 'pane' ? layer.id : null,
        hidden: layer.hidden,
      },
    ]
  })
}
