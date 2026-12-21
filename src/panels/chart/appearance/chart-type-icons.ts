// SPDX-License-Identifier: AGPL-3.0-only
import type { SVGAttributes } from 'react'
import {
  ChartArea,
  ChartCandlestick,
  ChartColumn,
  ChartLine,
  EyeOff,
  createLucideIcon,
  type LucideIcon,
} from 'lucide-react'

// 图型的图标（工具条上的收藏按钮、图型下拉的行首）。风格跟 lucide 的 Chart 系列一致：24 格、描边、左下一条坐标轴，
// lucide 里有合用的直接用（空心蜡烛、线、面积、柱状、隐藏），没有的自己画（2026-10-10；只看了 TradingView 工具条上有「图标」这件事，
// 没有参考它的图形）。每个图标在 16px 下要认得出：蜡烛实心、空心蜡烛描边，足迹是一格一格的柱，TPO 是居中的字母轮廓。

const AXES: ['path', { d: string }] = ['path', { d: 'M3 3v16a2 2 0 0 0 2 2h16' }]
const SOLID = { fill: 'currentColor' }

type Node = [tag: 'path' | 'rect' | 'circle', attrs: SVGAttributes<SVGElement>]
/** lucide 的图标节点要带 key（它自己用数组画子元素）；这里按顺序补上。 */
const icon = (name: string, nodes: Node[]) =>
  createLucideIcon(
    name,
    nodes.map(([tag, attrs], index) => [tag, { ...attrs, key: index }]),
  )

/** 实心蜡烛：lucide 的 ChartCandlestick 是描边的（刚好当空心蜡烛），这里是涂实的两根。 */
const Candles = icon('chart-candles', [
  AXES,
  ['path', { d: 'M9 5v4' }],
  ['rect', { width: 4, height: 6, x: 7, y: 9, rx: 1, ...SOLID }],
  ['path', { d: 'M9 15v2' }],
  ['path', { d: 'M17 3v2' }],
  ['rect', { width: 4, height: 8, x: 15, y: 5, rx: 1, ...SOLID }],
  ['path', { d: 'M17 13v3' }],
])

/** 美国线（OHLC）：一根竖线，左边一小横是开盘，右边一小横是收盘。 */
const UsBars = icon('chart-us-bars', [
  AXES,
  ['path', { d: 'M9 5v12' }],
  ['path', { d: 'M7 8h2' }],
  ['path', { d: 'M9 14h2' }],
  ['path', { d: 'M17 3v10' }],
  ['path', { d: 'M15 11h2' }],
  ['path', { d: 'M17 6h2' }],
])

/** 成交量柱：蜡烛的宽度跟成交量走，一宽一窄。 */
const VolumeBars = icon('chart-volume-bars', [
  AXES,
  ['path', { d: 'M9 5v2' }],
  ['rect', { width: 6, height: 7, x: 6, y: 7, rx: 1, ...SOLID }],
  ['path', { d: 'M9 14v3' }],
  ['path', { d: 'M18 4v2' }],
  ['rect', { width: 2, height: 6, x: 17, y: 6, rx: 0.5, ...SOLID }],
  ['path', { d: 'M18 12v3' }],
])

/** 带标记的线：折线，每个数据点一个实心点。 */
const LineMarkers = icon('chart-line-markers', [
  AXES,
  ['path', { d: 'm7.8 14.4 2.4-3.8' }],
  ['path', { d: 'm11.6 11.2 2 1.6' }],
  ['path', { d: 'm15.6 12 2.4-3.2' }],
  ['circle', { cx: 7, cy: 15, r: 1.25, ...SOLID }],
  ['circle', { cx: 11, cy: 10, r: 1.25, ...SOLID }],
  ['circle', { cx: 14.5, cy: 13, r: 1.25, ...SOLID }],
  ['circle', { cx: 19, cy: 8, r: 1.25, ...SOLID }],
])

/** 阶梯线：水平段与垂直段相连。 */
const StepLine = icon('chart-step-line', [AXES, ['path', { d: 'M7 15h4v-4h4v3h4V8' }]])

/** 高低收面积：最高与最低两条线之间填一层。 */
const HlcArea = icon('chart-hlc-area', [
  AXES,
  ['path', { d: 'M7 10l4-3 3 3 5-4v6l-5 4-3-3-4 3z', fill: 'currentColor', fillOpacity: 0.25 }],
])

/** 基线：一条虚线基准，价格线在它上下穿过。 */
const Baseline = icon('chart-baseline', [
  AXES,
  ['path', { d: 'M7 11h12', strokeDasharray: '2 2' }],
  ['path', { d: 'm7 16 4-6 3 4 5-7' }],
])

/** 高低柱：只画高到低的区间，上下各一小横。 */
const HighLow = icon('chart-high-low', [
  AXES,
  ['path', { d: 'M9 6v10' }],
  ['path', { d: 'M7.5 6h3' }],
  ['path', { d: 'M7.5 16h3' }],
  ['path', { d: 'M14 9v6' }],
  ['path', { d: 'M12.5 9h3' }],
  ['path', { d: 'M12.5 15h3' }],
  ['path', { d: 'M19 5v9' }],
  ['path', { d: 'M17.5 5h3' }],
  ['path', { d: 'M17.5 14h3' }],
])

/** 足迹：每根柱是按价位排的格子。 */
const FootprintIcon = icon('chart-footprint', [
  AXES,
  ['rect', { width: 5, height: 12, x: 7, y: 5, rx: 0.5 }],
  ['path', { d: 'M7 9h5' }],
  ['path', { d: 'M7 13h5' }],
  ['rect', { width: 5, height: 9, x: 14, y: 8, rx: 0.5 }],
  ['path', { d: 'M14 11h5' }],
  ['path', { d: 'M14 14h5' }],
])

/** TPO：居中的字母轮廓，一行比一行长再收回来。 */
const TpoIcon = icon('chart-tpo', [
  AXES,
  ['path', { d: 'M11 5h4' }],
  ['path', { d: 'M9 8h8' }],
  ['path', { d: 'M7 11h12' }],
  ['path', { d: 'M9 14h8' }],
  ['path', { d: 'M11 17h4' }],
])

/** Order Flow：一笔成交一个点，量大的点大，一条线连起来。 */
const OrderFlowIcon = icon('chart-order-flow', [
  AXES,
  ['path', { d: 'M9.1 12.9 10.9 11.1' }],
  ['path', { d: 'M15.5 10.7 17.8 12.2' }],
  ['circle', { cx: 8, cy: 14, r: 1.5 }],
  ['circle', { cx: 13, cy: 9, r: 3 }],
  ['circle', { cx: 19, cy: 13, r: 1.5 }],
])

/** 平均 K 线：蜡烛一级一级往上走，实体首尾相接。 */
const HeikinAshiIcon = icon('chart-heikin-ashi', [
  AXES,
  ['path', { d: 'M9 12v1' }],
  ['rect', { width: 3, height: 4, x: 7.5, y: 13, rx: 0.5, ...SOLID }],
  ['path', { d: 'M13.5 8v2' }],
  ['rect', { width: 3, height: 4, x: 12, y: 10, rx: 0.5, ...SOLID }],
  ['path', { d: 'M18 4v2' }],
  ['rect', { width: 3, height: 4, x: 16.5, y: 6, rx: 0.5, ...SOLID }],
])

/** 图型 id → 图标（CHART_TYPES 里的每个图型一个）。 */
export const CHART_TYPE_ICONS: Readonly<Record<string, LucideIcon>> = {
  bars: UsBars,
  candles: Candles,
  hollow: ChartCandlestick,
  volumeBars: VolumeBars,
  line: ChartLine,
  lineMarkers: LineMarkers,
  step: StepLine,
  area: ChartArea,
  hlcArea: HlcArea,
  baseline: Baseline,
  columns: ChartColumn,
  highLow: HighLow,
  footprint: FootprintIcon,
  tpo: TpoIcon,
  orderFlow: OrderFlowIcon,
  heikinAshi: HeikinAshiIcon,
  hidden: EyeOff,
}

export const chartTypeIcon = (id: string): LucideIcon => CHART_TYPE_ICONS[id] ?? Candles
