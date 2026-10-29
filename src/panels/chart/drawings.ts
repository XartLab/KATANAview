// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 工具的分组、组内小节与顺序搬自 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/data/drawing-toolbar.ts，
// 取自 28b5ede（2026-10-22）；图标换成 lucide，名字用中文（工具 id 沿用 OpenTrader 的，已有的保持原 id）。
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  AudioWaveform,
  Brush,
  CalendarRange,
  ChartCandlestick,
  ChartNoAxesGantt,
  Circle,
  CircleDashed,
  CircleDot,
  Clock,
  Compass,
  Crosshair,
  Fan,
  Flag,
  GitBranch,
  Ghost,
  GitFork,
  Grid3x3,
  Highlighter,
  Hourglass,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Minus,
  MessageCircle,
  MessageSquare,
  MousePointer2,
  MoveHorizontal,
  MoveUpRight,
  Orbit,
  PieChart,
  Pentagon,
  Pin,
  Plus,
  Radar,
  Route,
  Rows3,
  Ruler,
  SeparatorVertical,
  Smile,
  Shapes,
  Shell,
  Signpost,
  Slash,
  Square,
  StickyNote,
  StretchHorizontal,
  Table,
  Tag,
  Timer,
  Triangle,
  TrendingUp,
  Type,
  Waves,
  Waypoints,
  type LucideIcon,
  ZoomIn,
} from 'lucide-react'
import { findOverlaySpec, type DrawingKind } from '@katanaview/chart'
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { hotkeyKeys } from '../../hotkeys/match'

// 绘图工具：清单用 ATAS 的绘图对象（atas.md §2.3），分组按 OpenMarket 左轨的组、组内小节与顺序照 TradingView（经 OpenTrader 的清单）；
// OpenMarket 多出来的工具（区间轮廓与 TPO 等）还画不了，留在原处。
// 快捷键在快捷键表里（src/hotkeys），沿用 TradingView 的 Alt 组合（直接打字留给品种搜索）。趋势线（Alt+T）、垂直线（Alt+V）的键让给了足迹内容
// （Trades、Volume，照 ATAS X，见 shared.ts 的 FOOTPRINT_PRESETS）：两个工具还在绘图栏里，只是没有键。
// 文字、表格、图片的行内编辑见 DrawingTextEdit、DrawingTableEdit、DrawingImageDialog（#1038）；画笔、荧光笔按住画，折线、路径、Ghost feed 双击结束（#1056，手势在图表包的绘图层）。

/** kind：引擎绘图核心里的工具（照 TradingView 的工具名）；没有的还画不了。section：组内小节的标题，菜单里同一小节的工具连在一起。 */
export type DrawingTool = {
  id: string
  name: string
  kind?: DrawingKind
  readonly hotkey?: string
  /** 快捷键表里的动作（有快捷键的工具才有），提示框按它现读键。 */
  action?: HotkeyId
  section?: string
  icon?: LucideIcon
}

/** 有快捷键的工具：键每次现读（用户可以在设置 › 快捷键里改，#239），不在载入时抄一份。 */
const keyed = (
  id: string,
  name: string,
  kind: DrawingKind | undefined,
  action: HotkeyId,
  icon?: LucideIcon,
): DrawingTool => ({
  id,
  name,
  kind,
  icon,
  action,
  get hotkey() {
    return hotkeyKeys(action)
  },
})
/** 一个小节的工具：[id, 中文名, kind, 图标]；id 与 kind 相同的写一次。 */
type Row = readonly [id: string, name: string, kind: DrawingKind, icon: LucideIcon]
const section = (title: string, rows: readonly (Row | DrawingTool)[]): DrawingTool[] =>
  rows.map((row) => {
    // 带快捷键的工具用 getter 现读键，不能展开复制，原对象上加小节。
    if (!Array.isArray(row)) return Object.assign(row as DrawingTool, { section: title })
    const [id, name, kind, icon] = row as Row
    return { id, name, kind, icon, section: title }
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
      ...section('线条', [
        ['trend-line', '趋势线', 'trend-line', TrendingUp],
        ['ray', '射线', 'ray', MoveUpRight],
        ['info-line', '信息线', 'info-line', Info],
        ['extended-line', '延长线', 'extended-line', Slash],
        ['trend-angle', '趋势角', 'trend-angle', Compass],
        keyed('horizontal-line', '水平线', 'horizontal-line', 'chart.draw.horizontal-line', Minus),
        keyed('horizontal-ray', '水平射线', 'horizontal-ray', 'chart.draw.horizontal-ray', ArrowRight),
        ['vertical-line', '垂直线', 'vertical-line', SeparatorVertical],
        keyed('cross-line', '十字线', 'cross-line', 'chart.draw.cross-line', Plus),
      ]),
      ...section('通道', [
        ['channel', '通道', 'parallel-channel', Rows3],
        ['regression-trend', '回归趋势', 'regression-trend', Activity],
        ['flat-top-bottom', '平顶 / 平底', 'flat-top-bottom', StretchHorizontal],
        ['disjoint-channel', '不相交通道', 'disjoint-channel', Waypoints],
      ]),
      ...section('干草叉', [
        ['pitchfork', '干草叉', 'pitchfork', GitFork],
        ['schiff-pitchfork', 'Schiff 干草叉', 'schiff-pitchfork', GitFork],
        ['modified-schiff-pitchfork', '修正 Schiff 干草叉', 'modified-schiff-pitchfork', GitFork],
        ['inside-pitchfork', '内部干草叉', 'inside-pitchfork', GitFork],
      ]),
    ],
  },
  {
    id: 'fib',
    name: '斐波那契',
    icon: ChartNoAxesGantt,
    tools: [
      ...section('斐波那契', [
        keyed('fib-retracement', '斐波那契回撤', 'fib-retracement', 'chart.draw.fib-retracement', ChartNoAxesGantt),
        ['fib-extension', '斐波那契扩展', 'trend-based-fib-extension', ChartNoAxesGantt],
        ['fib-channel', '斐波那契通道', 'fib-channel', Rows3],
        ['fib-time-zone', '斐波那契时间周期', 'fib-time-zone', Clock],
        ['fib-fan', '斐波那契扇形', 'fib-speed-resistance-fan', Fan],
        ['trend-based-fib-time', '趋势斐波那契时间', 'trend-based-fib-time', Hourglass],
        ['fib-circles', '斐波那契圆', 'fib-circles', CircleDashed],
        ['fib-spiral', '斐波那契螺旋', 'fib-spiral', Shell],
        ['fib-speed-resistance-arcs', '斐波那契速度阻力弧', 'fib-speed-resistance-arcs', Orbit],
        ['fib-wedge', '斐波那契楔形', 'fib-wedge', Radar],
        ['pitchfan', '干草叉扇形', 'pitchfan', Fan],
      ]),
      ...section('江恩', [
        ['gann-box', '江恩箱', 'gann-box', Grid3x3],
        ['gann-square-fixed', '固定江恩方格', 'gann-square-fixed', LayoutGrid],
        ['gann-square', '江恩方格', 'gann-square', LayoutGrid],
        ['gann-fan', '江恩扇形', 'gann-fan', Fan],
      ]),
    ],
  },
  {
    id: 'patterns',
    name: '形态 · 艾略特',
    icon: Waves,
    tools: [
      ...section('图表形态', [
        ['xabcd-pattern', 'XABCD 形态', 'xabcd-pattern', GitBranch],
        ['cypher-pattern', 'Cypher 形态', 'cypher-pattern', GitBranch],
        ['head-and-shoulders', '头肩形态', 'head-and-shoulders', Waves],
        ['abcd-pattern', 'ABCD 形态', 'abcd-pattern', GitBranch],
        ['triangle-pattern', '三角形态', 'triangle-pattern', Triangle],
        ['three-drives-pattern', '三驱动形态', 'three-drives-pattern', Waves],
      ]),
      ...section('艾略特波浪', [
        ['elliott-wave', '艾略特波浪', 'elliott-impulse', Waves],
        ['elliott-correction', '艾略特修正浪', 'elliott-correction', Waves],
        ['elliott-triangle', '艾略特三角浪', 'elliott-triangle', Waves],
        ['elliott-double-combo', '艾略特双重组合浪', 'elliott-double-combo', Waves],
        ['elliott-triple-combo', '艾略特三重组合浪', 'elliott-triple-combo', Waves],
      ]),
      ...section('周期', [
        ['cyclic-lines', '循环线', 'cyclic-lines', SeparatorVertical],
        ['time-cycles', '时间周期', 'time-cycles', Timer],
        ['sine-line', '正弦线', 'sine-line', AudioWaveform],
      ]),
    ],
  },
  {
    id: 'forecast',
    name: '预测 · 成交量 · 区间',
    icon: ArrowUpRight,
    tools: [
      ...section('预测', [
        ['long-position', '多头仓位', 'long-position', ArrowUpRight],
        ['short-position', '空头仓位', 'short-position', ArrowDownRight],
        ['position-forecast', '仓位预测', 'position-forecast', ArrowUpRight],
        ['bar-pattern', 'K 线形态', 'bar-pattern', ChartCandlestick],
        ['ghost-feed', 'Ghost feed', 'ghost-feed', Ghost],
        ['sector', '扇区', 'sector', PieChart],
      ]),
      ...section('成交量', [
        keyed('anchored-vwap', '锚定 VWAP', 'anchored-vwap', 'chart.draw.anchored-vwap', Activity),
        ['fixed-range-volume-profile', '固定范围成交量分布', 'fixed-range-volume-profile', ChartNoAxesGantt],
        ['anchored-volume-profile', '锚定成交量分布', 'anchored-volume-profile', ChartNoAxesGantt],
        { id: 'market-profile', name: '区间轮廓与 TPO' },
        { id: 'dynamic-poc', name: '动态 POC' },
        { id: 'cvd-correlation', name: 'CVD 相关性' },
        { id: 'zigzag-tpo', name: 'ZigZag TPO 与轮廓' },
      ]),
    ],
  },
  {
    id: 'shapes',
    name: '形状',
    icon: Shapes,
    tools: [
      ...section('画笔', [
        ['brush', '画笔', 'brush', Brush],
        ['highlighter', '荧光笔', 'highlighter', Highlighter],
      ]),
      ...section('箭头', [
        ['arrow-marker', '箭头标记', 'arrow-marker', MoveUpRight],
        ['arrow-line', '箭头', 'arrow', MoveUpRight],
      ]),
      ...section('形状', [
        keyed('rectangle', '矩形', 'rectangle', 'chart.draw.rectangle', Square),
        ['rotated-rectangle', '旋转矩形', 'rotated-rectangle', Square],
        ['path', '路径', 'path', Route],
        ['circle', '圆', 'circle', Circle],
        ['ellipse', '椭圆', 'ellipse', Circle],
        ['polyline', '折线', 'polyline', Pentagon],
        ['triangle', '三角形', 'triangle', Triangle],
        ['arc', '弧', 'arc', Orbit],
        ['curve', '曲线', 'curve', Waypoints],
        ['double-curve', '双曲线', 'double-curve', Waypoints],
      ]),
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
      { id: 'marker-arrow-left', name: '左箭头标记', kind: 'arrow-mark-left' },
      { id: 'marker-arrow-right', name: '右箭头标记', kind: 'arrow-mark-right' },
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
      { id: 'price-label', name: '价格标签', kind: 'price-label', icon: Tag },
      { id: 'flag-mark', name: '旗帜标记', kind: 'flag-mark', icon: Flag },
      { id: 'highlight-y', name: '价格带高亮', kind: 'highlight-y' },
      { id: 'highlight-x', name: '时间带高亮', kind: 'highlight-x' },
    ],
  },
  {
    id: 'text',
    name: '文本',
    icon: Type,
    tools: [
      ...section('文字与便签', [
        ['text', '文本', 'text', Type],
        ['note', '便签', 'note', StickyNote],
        ['price-note', '价格便签', 'price-note', Tag],
        ['pin', '图钉', 'pin', Pin],
        ['table', '表格', 'table', Table],
        ['callout', '标注气泡', 'callout', MessageSquare],
        ['comment', '评论', 'comment', MessageCircle],
        ['signpost', '路标', 'signpost', Signpost],
      ]),
      ...section('内容', [['image', '图片', 'image', ImageIcon]]),
    ],
  },
  // 图标与表情（#1041，照 OpenTrader 的 font-icons 组，工具次序也照它）：三个工具都画引擎的 font-icon，差别只在选字形的那一页。
  {
    id: 'glyphs',
    name: '图标与表情',
    icon: Smile,
    tools: [
      { id: 'icon', name: '图标', kind: 'font-icon' },
      { id: 'emoji', name: '表情', kind: 'font-icon' },
      { id: 'sticker', name: '贴图', kind: 'font-icon' },
    ],
  },
]

export const MEASURE_GROUP: DrawingGroup = {
  id: 'measure',
  name: '测量',
  icon: Ruler,
  tools: [
    { id: 'ruler', name: '标尺' },
    { id: 'price-range', name: '价格范围', kind: 'price-range', icon: MoveHorizontal },
    { id: 'date-range', name: '日期范围', kind: 'date-range', icon: CalendarRange },
    { id: 'measure', name: '测量', kind: 'date-and-price-range' },
    // 框选放大（#687，照 TradingView 绘图栏的 Zoom In）：不是绘图，拿着它时图表盖一层 ZoomBox。
    { id: 'zoom-in', name: '框选放大', icon: ZoomIn },
  ],
}

export const ALL_DRAWING_TOOLS: readonly DrawingTool[] = [...DRAWING_GROUPS, MEASURE_GROUP].flatMap(
  (group) => group.tools,
)
/**
 * 绘图栏列哪些工具（#722，产品稿「路线」：点了没反应的入口先藏起来）：正式构建不列没有 kind 的（还画不了的）工具，
 * 一个工具都不剩的组整组不列；开发构建全列，没有 kind 的在菜单里标「未实装」。
 */
export function visibleTools(
  isProd: boolean,
  groups: readonly DrawingGroup[] = [...DRAWING_GROUPS, MEASURE_GROUP],
): DrawingGroup[] {
  if (!isProd) return [...groups]
  return groups.flatMap((group) => {
    const tools = group.tools.filter((tool) => tool.kind)
    return tools.length ? [{ ...group, tools }] : []
  })
}

export const toolIcon = (toolId: string): LucideIcon => {
  if (toolId === 'arrow') return MousePointer2
  for (const group of [...DRAWING_GROUPS, MEASURE_GROUP, CURSOR_GROUP]) {
    const tool = group.tools.find((item) => item.id === toolId)
    if (tool) return tool.icon ?? group.icon
  }
  return TrendingUp
}

/** 要先挑字形才能画的工具（选字形的面板先打开哪一页）。 */
export const GLYPH_TOOLS: Readonly<Record<string, 'emoji' | 'sticker' | 'icon'>> = {
  emoji: 'emoji',
  sticker: 'sticker',
  icon: 'icon',
}

/** 工具拿起后图表上的落点提示：画笔类按住拖动画，变长的（折线、路径、Ghost feed）逐点单击、双击结束，其余单击落点。 */
export function placementHint(kind: DrawingKind): string {
  const spec = findOverlaySpec(kind)
  if (spec?.freehand) return '按住拖动画'
  if (spec?.variableLength) return '逐点单击 · 双击结束'
  return '单击图表落点'
}
