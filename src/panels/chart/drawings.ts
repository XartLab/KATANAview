// SPDX-License-Identifier: AGPL-3.0-only
import {
  ArrowDownRight,
  ArrowUpRight,
  Brush,
  ChartNoAxesGantt,
  CircleDot,
  Crosshair,
  Tag,
  MousePointer2,
  Ruler,
  Smile,
  Shapes,
  TrendingUp,
  Type,
  Waves,
  type LucideIcon,
} from 'lucide-react'
import type { DrawingKind } from '@katanaview/chart'
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { hotkeyKeys } from '../../hotkeys/match'

// 绘图工具：清单用 ATAS 的绘图对象（atas.md §2.3），分组按 OpenMarket 左轨的组；OpenMarket 多出来的工具以后补。
// 快捷键在快捷键表里（src/hotkeys），沿用 TradingView 的 Alt 组合（直接打字留给品种搜索）。趋势线（Alt+T）、垂直线（Alt+V）的键让给了足迹内容
// （Trades、Volume，照 ATAS X，见 shared.ts 的 FOOTPRINT_PRESETS）：两个工具还在绘图栏里，只是没有键。

/** kind：引擎绘图核心里的工具（照 TradingView 的工具名）；没有的还画不了。 */
export type DrawingTool = { id: string; name: string; kind?: DrawingKind; readonly hotkey?: string }

/** 有快捷键的工具：键每次现读（用户可以在设置 › 快捷键里改，#239），不在载入时抄一份。 */
const keyed = (id: string, name: string, kind: DrawingKind | undefined, action: HotkeyId): DrawingTool => ({
  id,
  name,
  kind,
  get hotkey() {
    return hotkeyKeys(action)
  },
})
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
      keyed('horizontal-line', '水平线', 'horizontal-line', 'chart.draw.horizontal-line'),
      keyed('horizontal-ray', '水平射线', 'horizontal-ray', 'chart.draw.horizontal-ray'),
      { id: 'vertical-line', name: '垂直线', kind: 'vertical-line' },
      keyed('cross-line', '十字线', 'cross-line', 'chart.draw.cross-line'),
      { id: 'channel', name: '通道', kind: 'parallel-channel' },
    ],
  },
  {
    id: 'fib',
    name: '斐波那契',
    icon: ChartNoAxesGantt,
    tools: [
      keyed('fib-retracement', '斐波那契回撤', 'fib-retracement', 'chart.draw.fib-retracement'),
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
      keyed('anchored-vwap', '锚定 VWAP', 'anchored-vwap', 'chart.draw.anchored-vwap'),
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
      keyed('rectangle', '矩形', 'rectangle', 'chart.draw.rectangle'),
      { id: 'ellipse', name: '椭圆', kind: 'ellipse' },
      { id: 'triangle', name: '三角形', kind: 'triangle' },
    ],
  },
  {
    id: 'markers',
    name: '标记',
    icon: CircleDot,
    tools: [
      { id: 'marker-dot', name: '圆点标记', kind: 'marker-dot' },
      { id: 'marker-diamond', name: '菱形标记', kind: 'marker-diamond' },
      { id: 'marker-square', name: '方块标记', kind: 'marker-square' },
      { id: 'marker-arrow-up', name: '上箭头标记', kind: 'arrow-mark-up' },
      { id: 'marker-arrow-down', name: '下箭头标记', kind: 'arrow-mark-down' },
    ],
  },
  {
    id: 'labels',
    name: '标签 · 高亮',
    icon: Tag,
    tools: [
      { id: 'marker-label', name: '标签', kind: 'marker-label' },
      { id: 'marker-price-right', name: '右侧价格签', kind: 'marker-price-right' },
      { id: 'marker-price-left', name: '左侧价格签', kind: 'marker-price-left' },
      { id: 'highlight-y', name: '价格带高亮', kind: 'highlight-y' },
      { id: 'highlight-x', name: '时间带高亮', kind: 'highlight-x' },
    ],
  },
  { id: 'text', name: '文本', icon: Type, tools: [{ id: 'text', name: '文本', kind: 'text' }] },
  // 图标与表情（#1041，照 OpenTrader 的 Font Icons 组）：三个工具都画引擎的 font-icon，差别只在选字形的那一页。
  {
    id: 'glyphs',
    name: '图标与表情',
    icon: Smile,
    tools: [
      { id: 'emoji', name: '表情', kind: 'font-icon' },
      { id: 'sticker', name: '贴图', kind: 'font-icon' },
      { id: 'icon', name: '图标', kind: 'font-icon' },
    ],
  },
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

/** 要先挑字形才能画的工具（选字形的面板先打开哪一页）。 */
export const GLYPH_TOOLS: Readonly<Record<string, 'emoji' | 'sticker' | 'icon'>> = {
  emoji: 'emoji',
  sticker: 'sticker',
  icon: 'icon',
}
