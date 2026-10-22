// SPDX-License-Identifier: AGPL-3.0-only
import {
  ArrowDownRight,
  ArrowUpRight,
  Brush,
  ChartNoAxesGantt,
  Crosshair,
  MousePointer2,
  Ruler,
  Shapes,
  TrendingUp,
  Type,
  Waves,
  type LucideIcon,
} from 'lucide-react'
import type { DrawingKind } from '@katanaview/chart'
import { hotkeyKeys } from '../../hotkeys/match'

// 绘图工具：清单用 ATAS 的绘图对象（atas.md §2.3），分组按 OpenMarket 左轨的组；OpenMarket 多出来的工具以后补。
// 快捷键在快捷键表里（src/hotkeys），沿用 TradingView 的 Alt 组合（直接打字留给品种搜索）。趋势线（Alt+T）、垂直线（Alt+V）的键让给了足迹内容
// （Trades、Volume，照 ATAS X，见 shared.ts 的 FOOTPRINT_PRESETS）：两个工具还在绘图栏里，只是没有键。

/** kind：引擎绘图核心里的工具（照 TradingView 的工具名）；没有的还画不了。 */
export type DrawingTool = { id: string; name: string; kind?: DrawingKind; hotkey?: string }
export type DrawingGroup = { id: string; name: string; icon: LucideIcon; tools: readonly DrawingTool[] }

export const CURSOR_GROUP: DrawingGroup = {
  id: 'cursor',
  name: '光标',
  icon: Crosshair,
  tools: [
    { id: 'crosshair', name: '十字线' },
    { id: 'dot', name: '圆点' },
    { id: 'arrow', name: '箭头' },
  ],
}

export const DRAWING_GROUPS: readonly DrawingGroup[] = [
  {
    id: 'lines',
    name: '线条 · 通道',
    icon: TrendingUp,
    tools: [
      { id: 'trend-line', name: '趋势线', kind: 'trend-line' },
      { id: 'trend-angle', name: '趋势角', kind: 'trend-angle' },
      {
        id: 'horizontal-line',
        name: '水平线',
        kind: 'horizontal-line',
        hotkey: hotkeyKeys('chart.draw.horizontal-line'),
      },
      {
        id: 'horizontal-ray',
        name: '水平射线',
        kind: 'horizontal-ray',
        hotkey: hotkeyKeys('chart.draw.horizontal-ray'),
      },
      { id: 'vertical-line', name: '垂直线', kind: 'vertical-line' },
      { id: 'cross-line', name: '十字线', kind: 'cross-line', hotkey: hotkeyKeys('chart.draw.cross-line') },
      { id: 'channel', name: '通道', kind: 'parallel-channel' },
    ],
  },
  {
    id: 'fib',
    name: '斐波那契',
    icon: ChartNoAxesGantt,
    tools: [
      {
        id: 'fib-retracement',
        name: '斐波那契回撤',
        kind: 'fib-retracement',
        hotkey: hotkeyKeys('chart.draw.fib-retracement'),
      },
      { id: 'fib-extension', name: '斐波那契扩展', kind: 'trend-based-fib-extension' },
      { id: 'fib-fan', name: '斐波那契扇形', kind: 'fib-speed-resistance-fan' },
    ],
  },
  {
    id: 'patterns',
    name: '形态 · 艾略特',
    icon: Waves,
    tools: [{ id: 'elliott-wave', name: '艾略特波浪', kind: 'elliott-impulse' }],
  },
  {
    id: 'forecast',
    name: '预测 · 成交量 · 区间',
    icon: ArrowUpRight,
    tools: [
      { id: 'long-position', name: '多头仓位', kind: 'long-position' },
      { id: 'short-position', name: '空头仓位', kind: 'short-position' },
      { id: 'anchored-vwap', name: '锚定 VWAP', kind: 'anchored-vwap', hotkey: hotkeyKeys('chart.draw.anchored-vwap') },
      { id: 'market-profile', name: '区间轮廓与 TPO' },
      { id: 'dynamic-poc', name: '动态 POC' },
      { id: 'cvd-correlation', name: 'CVD 相关性' },
      { id: 'zigzag-tpo', name: 'ZigZag TPO 与轮廓' },
    ],
  },
  { id: 'freehand', name: '手绘', icon: Brush, tools: [{ id: 'brush', name: '画笔' }] },
  {
    id: 'shapes',
    name: '形状',
    icon: Shapes,
    tools: [
      { id: 'rectangle', name: '矩形', kind: 'rectangle', hotkey: hotkeyKeys('chart.draw.rectangle') },
      { id: 'ellipse', name: '椭圆', kind: 'ellipse' },
      { id: 'triangle', name: '三角形', kind: 'triangle' },
    ],
  },
  { id: 'text', name: '文本', icon: Type, tools: [{ id: 'text', name: '文本', kind: 'text' }] },
]

export const MEASURE_GROUP: DrawingGroup = {
  id: 'measure',
  name: '测量',
  icon: Ruler,
  tools: [
    { id: 'ruler', name: '标尺' },
    { id: 'measure', name: '测量', kind: 'date-and-price-range' },
  ],
}

export const ALL_DRAWING_TOOLS: readonly DrawingTool[] = [...DRAWING_GROUPS, MEASURE_GROUP].flatMap(
  (group) => group.tools,
)
export const toolIcon = (toolId: string): LucideIcon => {
  if (toolId === 'short-position') return ArrowDownRight
  if (toolId === 'arrow') return MousePointer2
  return (
    [...DRAWING_GROUPS, MEASURE_GROUP, CURSOR_GROUP].find((group) => group.tools.some((tool) => tool.id === toolId))
      ?.icon ?? TrendingUp
  )
}
