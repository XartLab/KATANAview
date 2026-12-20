// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 工具的分组、组内小节与顺序搬自 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/data/drawing-toolbar.ts，
// 取自 28b5ede（2026-10-22）；图标换成 lucide，名字用中文（工具 id 沿用 OpenTrader 的，已有的保持原 id）。
import {
  Anchor,
  ArrowBigDown,
  ArrowBigLeft,
  ArrowBigRight,
  ArrowBigUp,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  AudioWaveform,
  Brush,
  CalendarRange,
  ChartBarStacked,
  ChartCandlestick,
  ChartLine,
  ChartNoAxesGantt,
  ChartScatter,
  ChartSpline,
  Circle,
  CircleDot,
  Clock,
  Crosshair,
  Diamond,
  Dot,
  Ellipse,
  Eraser,
  Fan,
  Flag,
  Ghost,
  Grid3x3,
  Highlighter,
  Hourglass,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  LineSquiggle,
  Minus,
  MessageCircle,
  MessageSquare,
  MousePointer2,
  Move,
  MoveUpRight,
  MoveVertical,
  NotepadText,
  PieChart,
  Pentagon,
  Pin,
  Plus,
  Radar,
  Rainbow,
  RectangleEllipsis,
  RectangleHorizontal,
  RectangleVertical,
  Route,
  Ruler,
  SeparatorVertical,
  Shapes,
  Shell,
  Signpost,
  Slash,
  Smile,
  Spline,
  Square,
  SquareSquare,
  Sticker,
  StickyNote,
  StretchHorizontal,
  Table,
  Tag,
  Target,
  Timer,
  Triangle,
  TrendingUp,
  Type,
  Waves,
  type LucideIcon,
  ZoomIn,
} from 'lucide-react'
import { i18n } from '@lingui/core'
import { findOverlaySpec, type DrawingKind } from '@katanaview/chart'
import type { HotkeyId } from '../../../hotkeys/hotkey-table'
import { hotkeyKeys } from '../../../hotkeys/match'
import { AbcdPattern } from './tool-icons/AbcdPattern'
import { AnchoredVolumeProfile } from './tool-icons/AnchoredVolumeProfile'
import { Arc } from './tool-icons/Arc'
import { ArrowMarker } from './tool-icons/ArrowMarker'
import { CyclicLines } from './tool-icons/CyclicLines'
import { CypherPattern } from './tool-icons/CypherPattern'
import { DisjointChannel } from './tool-icons/DisjointChannel'
import { ElliottCorrection } from './tool-icons/ElliottCorrection'
import { ElliottDoubleCombo } from './tool-icons/ElliottDoubleCombo'
import { ElliottTriangle } from './tool-icons/ElliottTriangle'
import { ElliottTripleCombo } from './tool-icons/ElliottTripleCombo'
import { FibChannel } from './tool-icons/FibChannel'
import { FibExtension } from './tool-icons/FibExtension'
import { FibRetracement } from './tool-icons/FibRetracement'
import { GannFan } from './tool-icons/GannFan'
import { GannSquare } from './tool-icons/GannSquare'
import { HeadAndShoulders } from './tool-icons/HeadAndShoulders'
import { InsidePitchfork } from './tool-icons/InsidePitchfork'
import { ModifiedSchiffPitchfork } from './tool-icons/ModifiedSchiffPitchfork'
import { ParallelChannel } from './tool-icons/ParallelChannel'
import { Pitchfan } from './tool-icons/Pitchfan'
import { Pitchfork } from './tool-icons/Pitchfork'
import { PositionForecast } from './tool-icons/PositionForecast'
import { PriceMarkLeft } from './tool-icons/PriceMarkLeft'
import { PriceMarkRight } from './tool-icons/PriceMarkRight'
import { Ray } from './tool-icons/Ray'
import { RegressionTrend } from './tool-icons/RegressionTrend'
import { RotatedRectangle } from './tool-icons/RotatedRectangle'
import { SchiffPitchfork } from './tool-icons/SchiffPitchfork'
import { ThreeDrives } from './tool-icons/ThreeDrives'
import { TrendAngle } from './tool-icons/TrendAngle'
import { TrianglePattern } from './tool-icons/TrianglePattern'
import { XabcdPattern } from './tool-icons/XabcdPattern'

// 绘图工具：清单用 ATAS 的绘图对象（atas.md §2.3），分组按 OpenMarket 左轨的组、组内小节与顺序照 TradingView（经 OpenTrader 的清单）；
// OpenMarket 多出来的工具（区间轮廓与 TPO 等）还画不了，留在原处。
// 快捷键在快捷键表里（src/hotkeys），沿用 TradingView 的 Alt 组合（直接打字留给品种搜索）。趋势线（Alt+T）、垂直线（Alt+V）的键让给了足迹内容
// （Trades、Volume，照 ATAS X，见 shared.ts 的 FOOTPRINT_PRESETS）：两个工具还在绘图栏里，只是没有键。
// 文字、表格、图片的行内编辑见 DrawingTextEdit、DrawingTableEdit、DrawingImageDialog（#1038）；画笔、荧光笔按住画，折线、路径、Ghost feed 双击结束（#1056，手势在图表包的绘图层）。

/** kind：引擎绘图核心里的工具（照 TradingView 的工具名）；没有的还画不了。section：组内小节的标题，菜单里同一小节的工具连在一起。 */
export type DrawingTool = {
  id: string
  /** 名字的文案，现读当前界面语言；显式 id drawing.<id>.title。 */
  readonly title: () => string
  /** 当前界面语言的名字（现读，切语言跟着变；不要展开复制本对象，展开会把它定死）。 */
  readonly name: string
  kind?: DrawingKind
  /** 不画图形、拿着它图表面板自己盖一层处理的工具（框选放大）：没有 kind 也算实装的，正式构建照列。 */
  overlay?: true
  readonly hotkey?: string
  /** 快捷键表里的动作（有快捷键的工具才有），提示框按它现读键。 */
  action?: HotkeyId
  section?: () => string
  /** 搜索别名（只用来搜，不显示）：换名前的旧名与别称；静态挂在工具 id 上。 */
  readonly aliases?: readonly string[]
  /** 每个工具一个自己的图标（#721），不许跟别的工具共用；必填，新加的工具缺了图标类型检查就报错。 */
  icon: LucideIcon
}

// 搜索别名（只用来搜，不显示）：工具换名前的旧中文名与别称，按工具 id 挂。
// 这些中文是搜索数据，不是界面文案，所以这一段豁免 katana-i18n/no-cjk-literal（原因：别名不走文案目录，名字本身仍走 i18n._）。
// oxlint-disable katana-i18n/no-cjk-literal
const DRAWING_ALIASES: Readonly<Record<string, readonly string[]>> = {
  channel: ['通道'],
  'disjoint-channel': ['不相交通道'],
  'fib-extension': ['斐波那契扩展'],
  'fib-time-zone': ['斐波那契时间周期'],
  'fib-fan': ['斐波那契扇形'],
  'trend-based-fib-time': ['趋势斐波那契时间'],
  'fib-circles': ['斐波那契圆'],
  'fib-spiral': ['斐波那契螺旋'],
  'gann-square-fixed': ['固定江恩方格'],
  'gann-square': ['江恩方格'],
  'gann-fan': ['江恩扇形'],
  'cypher-pattern': ['Cypher 形态'],
  'three-drives-pattern': ['三驱动形态'],
  highlighter: ['荧光笔'],
  arc: ['弧'],
  note: ['便签'],
  'price-note': ['价格便签'],
  callout: ['标注气泡'],
  signpost: ['路标'],
  'flag-mark': ['旗帜标记'],
  'ghost-feed': ['Ghost feed'],
  'fixed-volume-profile': ['固定范围成交量分布'],
  'anchored-volume-profile': ['锚定成交量分布'],
  'market-profile': ['Market Profile 与 TPO'],
}
// oxlint-enable katana-i18n/no-cjk-literal

/** 补上现读的 name 与搜索别名：每个工具都经它建，名字随界面语言。 */
const named = (tool: Omit<DrawingTool, 'name' | 'aliases'>): DrawingTool =>
  Object.defineProperties(tool, {
    name: { get: () => tool.title(), enumerable: true },
    aliases: { value: DRAWING_ALIASES[tool.id] ?? [], enumerable: true },
  }) as DrawingTool

/** 有快捷键的工具：键每次现读（用户可以在设置 › 快捷键里改，#239），不在载入时抄一份。 */
const keyed = (
  id: string,
  title: () => string,
  kind: DrawingKind | undefined,
  action: HotkeyId,
  icon: LucideIcon,
): DrawingTool =>
  named({
    id,
    title,
    kind,
    icon,
    action,
    get hotkey() {
      return hotkeyKeys(action)
    },
  })
/** 一个小节的工具：[id, 名字的文案, kind, 图标]。 */
type Row = readonly [id: string, title: () => string, kind: DrawingKind, icon: LucideIcon]
/** 组内小节的标题（现读）。 */
const SECTION_LINES = () => i18n._({ id: 'drawing.section.lines.title', message: '线条' })
const SECTION_CHANNELS = () => i18n._({ id: 'drawing.section.channels.title', message: '通道' })
const SECTION_PITCHFORK = () => i18n._({ id: 'drawing.section.pitchfork.title', message: '干草叉' })
const SECTION_FIB = () => i18n._({ id: 'drawing.section.fib.title', message: '斐波那契' })
const SECTION_GANN = () => i18n._({ id: 'drawing.section.gann.title', message: '江恩' })
const SECTION_CHART_PATTERNS = () => i18n._({ id: 'drawing.section.chart-patterns.title', message: '图表形态' })
const SECTION_ELLIOTT = () => i18n._({ id: 'drawing.section.elliott.title', message: '艾略特波浪' })
const SECTION_CYCLES = () => i18n._({ id: 'drawing.section.cycles.title', message: '周期' })
const SECTION_FORECAST = () => i18n._({ id: 'drawing.section.forecast.title', message: '预测' })
const SECTION_VOLUME = () => i18n._({ id: 'drawing.section.volume.title', message: '成交量' })
const SECTION_BRUSH = () => i18n._({ id: 'drawing.section.brush.title', message: '画笔' })
const SECTION_ARROWS = () => i18n._({ id: 'drawing.section.arrows.title', message: '箭头' })
const SECTION_SHAPES = () => i18n._({ id: 'drawing.section.shapes.title', message: '形状' })
const SECTION_TEXT_NOTES = () => i18n._({ id: 'drawing.section.text-notes.title', message: '文字与便签' })
const SECTION_CONTENT = () => i18n._({ id: 'drawing.section.content.title', message: '内容' })
/** 一个小节的工具。 */
const section = (title: () => string, rows: readonly (Row | DrawingTool)[]): DrawingTool[] =>
  rows.map((row) => {
    // 带快捷键的工具用 getter 现读键，不能展开复制，原对象上加小节。
    if (!Array.isArray(row)) return Object.assign(row as DrawingTool, { section: title })
    const [id, name, kind, icon] = row as Row
    return named({ id, title: name, kind, icon, section: title })
  })
/** title：组名的文案，现读当前界面语言。 */
export type DrawingGroup = { id: string; title: () => string; tools: readonly DrawingTool[] }

export const CURSOR_GROUP: DrawingGroup = {
  id: 'cursor',
  title: () => i18n._({ id: 'drawing.group.cursor.title', message: '光标' }),
  tools: [
    named({
      id: 'crosshair',
      title: () => i18n._({ id: 'drawing.crosshair.title', message: '十字线' }),
      icon: Crosshair,
    }),
    named({ id: 'dot', title: () => i18n._({ id: 'drawing.dot.title', message: '圆点' }), icon: Dot }),
    named({ id: 'arrow', title: () => i18n._({ id: 'drawing.arrow.title', message: '箭头' }), icon: MousePointer2 }),
    // 橡皮擦（照 TradingView 光标组的 Eraser：点哪个绘图删哪个，#836）。
    named({ id: 'eraser', title: () => i18n._({ id: 'drawing.eraser.title', message: '橡皮擦' }), icon: Eraser }),
  ],
}

// 图标（#721）：每个工具一个，不跟别的工具共用（drawings.test.ts 查）。lucide 里有意思对得上的直接用，对不上的自己画在
// tool-icons/（照 TradingView、OpenMarket 每个工具一个图标的做法，图形自己画，不取它们的图标文件）。
export const DRAWING_GROUPS: readonly DrawingGroup[] = [
  {
    id: 'lines',
    title: () => i18n._({ id: 'drawing.group.lines.title', message: '线条 · 通道' }),
    tools: [
      ...section(SECTION_LINES, [
        ['trend-line', () => i18n._({ id: 'drawing.trend-line.title', message: '趋势线' }), 'trend-line', TrendingUp],
        ['ray', () => i18n._({ id: 'drawing.ray.title', message: '射线' }), 'ray', Ray],
        ['info-line', () => i18n._({ id: 'drawing.info-line.title', message: '信息线' }), 'info-line', Info],
        [
          'extended-line',
          () => i18n._({ id: 'drawing.extended-line.title', message: '延长线' }),
          'extended-line',
          Slash,
        ],
        [
          'trend-angle',
          () => i18n._({ id: 'drawing.trend-angle.title', message: '趋势角' }),
          'trend-angle',
          TrendAngle,
        ],
        keyed(
          'horizontal-line',
          () => i18n._({ id: 'drawing.horizontal-line.title', message: '水平线' }),
          'horizontal-line',
          'chart.draw.horizontal-line',
          Minus,
        ),
        keyed(
          'horizontal-ray',
          () => i18n._({ id: 'drawing.horizontal-ray.title', message: '水平射线' }),
          'horizontal-ray',
          'chart.draw.horizontal-ray',
          ArrowRight,
        ),
        [
          'vertical-line',
          () => i18n._({ id: 'drawing.vertical-line.title', message: '垂直线' }),
          'vertical-line',
          SeparatorVertical,
        ],
        keyed(
          'cross-line',
          () => i18n._({ id: 'drawing.cross-line.title', message: '十字线' }),
          'cross-line',
          'chart.draw.cross-line',
          Plus,
        ),
      ]),
      ...section(SECTION_CHANNELS, [
        [
          'channel',
          () => i18n._({ id: 'drawing.channel.title', message: '平行通道' }),
          'parallel-channel',
          ParallelChannel,
        ],
        [
          'regression-trend',
          () => i18n._({ id: 'drawing.regression-trend.title', message: '回归趋势' }),
          'regression-trend',
          RegressionTrend,
        ],
        [
          'flat-top-bottom',
          () => i18n._({ id: 'drawing.flat-top-bottom.title', message: '平顶 / 平底' }),
          'flat-top-bottom',
          StretchHorizontal,
        ],
        [
          'disjoint-channel',
          () => i18n._({ id: 'drawing.disjoint-channel.title', message: '不连续通道' }),
          'disjoint-channel',
          DisjointChannel,
        ],
      ]),
      ...section(SECTION_PITCHFORK, [
        ['pitchfork', () => i18n._({ id: 'drawing.pitchfork.title', message: '干草叉' }), 'pitchfork', Pitchfork],
        [
          'schiff-pitchfork',
          () => i18n._({ id: 'drawing.schiff-pitchfork.title', message: '希夫干草叉' }),
          'schiff-pitchfork',
          SchiffPitchfork,
        ],
        [
          'modified-schiff-pitchfork',
          () => i18n._({ id: 'drawing.modified-schiff-pitchfork.title', message: '改良希夫干草叉' }),
          'modified-schiff-pitchfork',
          ModifiedSchiffPitchfork,
        ],
        [
          'inside-pitchfork',
          () => i18n._({ id: 'drawing.inside-pitchfork.title', message: '内部干草叉' }),
          'inside-pitchfork',
          InsidePitchfork,
        ],
      ]),
    ],
  },
  {
    id: 'fib',
    title: () => i18n._({ id: 'drawing.group.fib.title', message: '斐波那契' }),
    tools: [
      ...section(SECTION_FIB, [
        keyed(
          'fib-retracement',
          () => i18n._({ id: 'drawing.fib-retracement.title', message: '斐波那契回撤' }),
          'fib-retracement',
          'chart.draw.fib-retracement',
          FibRetracement,
        ),
        [
          'fib-extension',
          () => i18n._({ id: 'drawing.fib-extension.title', message: '斐波那契趋势扩展' }),
          'trend-based-fib-extension',
          FibExtension,
        ],
        [
          'fib-channel',
          () => i18n._({ id: 'drawing.fib-channel.title', message: '斐波那契通道' }),
          'fib-channel',
          FibChannel,
        ],
        [
          'fib-time-zone',
          () => i18n._({ id: 'drawing.fib-time-zone.title', message: '斐波那契时区' }),
          'fib-time-zone',
          Clock,
        ],
        [
          'fib-fan',
          () => i18n._({ id: 'drawing.fib-fan.title', message: '斐波那契速度阻力扇' }),
          'fib-speed-resistance-fan',
          Fan,
        ],
        [
          'trend-based-fib-time',
          () => i18n._({ id: 'drawing.trend-based-fib-time.title', message: '斐波那契趋势时间' }),
          'trend-based-fib-time',
          Hourglass,
        ],
        [
          'fib-circles',
          () => i18n._({ id: 'drawing.fib-circles.title', message: '斐波那契圈' }),
          'fib-circles',
          Target,
        ],
        [
          'fib-spiral',
          () => i18n._({ id: 'drawing.fib-spiral.title', message: '斐波那契螺旋线' }),
          'fib-spiral',
          Shell,
        ],
        [
          'fib-speed-resistance-arcs',
          () => i18n._({ id: 'drawing.fib-speed-resistance-arcs.title', message: '斐波那契速度阻力弧' }),
          'fib-speed-resistance-arcs',
          Rainbow,
        ],
        ['fib-wedge', () => i18n._({ id: 'drawing.fib-wedge.title', message: '斐波那契楔形' }), 'fib-wedge', Radar],
        ['pitchfan', () => i18n._({ id: 'drawing.pitchfan.title', message: 'Pitchfan' }), 'pitchfan', Pitchfan],
      ]),
      ...section(SECTION_GANN, [
        ['gann-box', () => i18n._({ id: 'drawing.gann-box.title', message: '江恩箱' }), 'gann-box', Grid3x3],
        [
          'gann-square-fixed',
          () => i18n._({ id: 'drawing.gann-square-fixed.title', message: '固定江恩正方' }),
          'gann-square-fixed',
          LayoutGrid,
        ],
        [
          'gann-square',
          () => i18n._({ id: 'drawing.gann-square.title', message: '江恩正方' }),
          'gann-square',
          GannSquare,
        ],
        ['gann-fan', () => i18n._({ id: 'drawing.gann-fan.title', message: '江恩角度线' }), 'gann-fan', GannFan],
      ]),
    ],
  },
  {
    id: 'patterns',
    title: () => i18n._({ id: 'drawing.group.patterns.title', message: '形态 · 艾略特' }),
    tools: [
      ...section(SECTION_CHART_PATTERNS, [
        [
          'xabcd-pattern',
          () => i18n._({ id: 'drawing.xabcd-pattern.title', message: 'XABCD 形态' }),
          'xabcd-pattern',
          XabcdPattern,
        ],
        [
          'cypher-pattern',
          () => i18n._({ id: 'drawing.cypher-pattern.title', message: 'Cypher（赛福）谐波形态' }),
          'cypher-pattern',
          CypherPattern,
        ],
        [
          'head-and-shoulders',
          () => i18n._({ id: 'drawing.head-and-shoulders.title', message: '头肩形态' }),
          'head-and-shoulders',
          HeadAndShoulders,
        ],
        [
          'abcd-pattern',
          () => i18n._({ id: 'drawing.abcd-pattern.title', message: 'ABCD 形态' }),
          'abcd-pattern',
          AbcdPattern,
        ],
        [
          'triangle-pattern',
          () => i18n._({ id: 'drawing.triangle-pattern.title', message: '三角形态' }),
          'triangle-pattern',
          TrianglePattern,
        ],
        [
          'three-drives-pattern',
          () => i18n._({ id: 'drawing.three-drives-pattern.title', message: '三驱形态' }),
          'three-drives-pattern',
          ThreeDrives,
        ],
      ]),
      ...section(SECTION_ELLIOTT, [
        [
          'elliott-wave',
          () => i18n._({ id: 'drawing.elliott-wave.title', message: '艾略特波浪' }),
          'elliott-impulse',
          Waves,
        ],
        [
          'elliott-correction',
          () => i18n._({ id: 'drawing.elliott-correction.title', message: '艾略特修正浪' }),
          'elliott-correction',
          ElliottCorrection,
        ],
        [
          'elliott-triangle',
          () => i18n._({ id: 'drawing.elliott-triangle.title', message: '艾略特三角浪' }),
          'elliott-triangle',
          ElliottTriangle,
        ],
        [
          'elliott-double-combo',
          () => i18n._({ id: 'drawing.elliott-double-combo.title', message: '艾略特双重组合浪' }),
          'elliott-double-combo',
          ElliottDoubleCombo,
        ],
        [
          'elliott-triple-combo',
          () => i18n._({ id: 'drawing.elliott-triple-combo.title', message: '艾略特三重组合浪' }),
          'elliott-triple-combo',
          ElliottTripleCombo,
        ],
      ]),
      ...section(SECTION_CYCLES, [
        [
          'cyclic-lines',
          () => i18n._({ id: 'drawing.cyclic-lines.title', message: '循环线' }),
          'cyclic-lines',
          CyclicLines,
        ],
        ['time-cycles', () => i18n._({ id: 'drawing.time-cycles.title', message: '时间周期' }), 'time-cycles', Timer],
        ['sine-line', () => i18n._({ id: 'drawing.sine-line.title', message: '正弦线' }), 'sine-line', AudioWaveform],
      ]),
    ],
  },
  {
    id: 'forecast',
    title: () => i18n._({ id: 'drawing.group.forecast.title', message: '预测 · 成交量 · 区间' }),
    tools: [
      ...section(SECTION_FORECAST, [
        [
          'long-position',
          () => i18n._({ id: 'drawing.long-position.title', message: '多头仓位' }),
          'long-position',
          ArrowUpRight,
        ],
        [
          'short-position',
          () => i18n._({ id: 'drawing.short-position.title', message: '空头仓位' }),
          'short-position',
          ArrowDownRight,
        ],
        [
          'position-forecast',
          () => i18n._({ id: 'drawing.position-forecast.title', message: '仓位预测' }),
          'position-forecast',
          PositionForecast,
        ],
        [
          'bar-pattern',
          () => i18n._({ id: 'drawing.bar-pattern.title', message: 'K 线形态复制' }),
          'bar-pattern',
          ChartCandlestick,
        ],
        ['ghost-feed', () => i18n._({ id: 'drawing.ghost-feed.title', message: '模拟 K 线' }), 'ghost-feed', Ghost],
        ['sector', () => i18n._({ id: 'drawing.sector.title', message: '扇区' }), 'sector', PieChart],
      ]),
      ...section(SECTION_VOLUME, [
        keyed(
          'anchored-vwap',
          () => i18n._({ id: 'drawing.anchored-vwap.title', message: '锚定 VWAP' }),
          'anchored-vwap',
          'chart.draw.anchored-vwap',
          Anchor,
        ),
        [
          'fixed-range-volume-profile',
          () => i18n._({ id: 'drawing.fixed-range-volume-profile.title', message: '固定范围成交量分布图' }),
          'fixed-range-volume-profile',
          ChartNoAxesGantt,
        ],
        [
          'anchored-volume-profile',
          () => i18n._({ id: 'drawing.anchored-volume-profile.title', message: '锚定成交量分布图' }),
          'anchored-volume-profile',
          AnchoredVolumeProfile,
        ],
        named({
          id: 'market-profile',
          title: () => i18n._({ id: 'drawing.market-profile.title', message: 'Market Profile' }),
          icon: ChartBarStacked,
        }),
        named({
          id: 'dynamic-poc',
          title: () => i18n._({ id: 'drawing.dynamic-poc.title', message: '动态 POC' }),
          icon: ChartSpline,
        }),
        named({
          id: 'cvd-correlation',
          title: () => i18n._({ id: 'drawing.cvd-correlation.title', message: 'CVD 相关性' }),
          icon: ChartScatter,
        }),
        named({
          id: 'zigzag-tpo',
          title: () => i18n._({ id: 'drawing.zigzag-tpo.title', message: 'ZigZag TPO 与 Market Profile' }),
          icon: ChartLine,
        }),
      ]),
    ],
  },
  {
    id: 'shapes',
    title: () => i18n._({ id: 'drawing.group.shapes.title', message: '形状' }),
    tools: [
      ...section(SECTION_BRUSH, [
        ['brush', () => i18n._({ id: 'drawing.brush.title', message: '画笔' }), 'brush', Brush],
        ['highlighter', () => i18n._({ id: 'drawing.highlighter.title', message: '高亮' }), 'highlighter', Highlighter],
      ]),
      ...section(SECTION_ARROWS, [
        [
          'arrow-marker',
          () => i18n._({ id: 'drawing.arrow-marker.title', message: '箭头标记' }),
          'arrow-marker',
          ArrowMarker,
        ],
        ['arrow-line', () => i18n._({ id: 'drawing.arrow-line.title', message: '箭头' }), 'arrow', MoveUpRight],
      ]),
      ...section(SECTION_SHAPES, [
        keyed(
          'rectangle',
          () => i18n._({ id: 'drawing.rectangle.title', message: '矩形' }),
          'rectangle',
          'chart.draw.rectangle',
          Square,
        ),
        [
          'rotated-rectangle',
          () => i18n._({ id: 'drawing.rotated-rectangle.title', message: '旋转矩形' }),
          'rotated-rectangle',
          RotatedRectangle,
        ],
        ['path', () => i18n._({ id: 'drawing.path.title', message: '路径' }), 'path', Route],
        ['circle', () => i18n._({ id: 'drawing.circle.title', message: '圆' }), 'circle', Circle],
        ['ellipse', () => i18n._({ id: 'drawing.ellipse.title', message: '椭圆' }), 'ellipse', Ellipse],
        ['polyline', () => i18n._({ id: 'drawing.polyline.title', message: '折线' }), 'polyline', Pentagon],
        ['triangle', () => i18n._({ id: 'drawing.triangle.title', message: '三角形' }), 'triangle', Triangle],
        ['arc', () => i18n._({ id: 'drawing.arc.title', message: '弧形' }), 'arc', Arc],
        ['curve', () => i18n._({ id: 'drawing.curve.title', message: '曲线' }), 'curve', Spline],
        [
          'double-curve',
          () => i18n._({ id: 'drawing.double-curve.title', message: '双曲线' }),
          'double-curve',
          LineSquiggle,
        ],
      ]),
    ],
  },
  {
    id: 'markers',
    title: () => i18n._({ id: 'drawing.group.markers.title', message: '标记' }),
    tools: [
      named({
        id: 'marker-dot',
        title: () => i18n._({ id: 'drawing.marker-dot.title', message: '圆点标记' }),
        kind: 'marker-dot',
        icon: CircleDot,
      }),
      named({
        id: 'marker-diamond',
        title: () => i18n._({ id: 'drawing.marker-diamond.title', message: '菱形标记' }),
        kind: 'marker-diamond',
        icon: Diamond,
      }),
      named({
        id: 'marker-square',
        title: () => i18n._({ id: 'drawing.marker-square.title', message: '方块标记' }),
        kind: 'marker-square',
        icon: SquareSquare,
      }),
      named({
        id: 'marker-arrow-up',
        title: () => i18n._({ id: 'drawing.marker-arrow-up.title', message: '上箭头标记' }),
        kind: 'arrow-mark-up',
        icon: ArrowBigUp,
      }),
      named({
        id: 'marker-arrow-down',
        title: () => i18n._({ id: 'drawing.marker-arrow-down.title', message: '下箭头标记' }),
        kind: 'arrow-mark-down',
        icon: ArrowBigDown,
      }),
      named({
        id: 'marker-arrow-left',
        title: () => i18n._({ id: 'drawing.marker-arrow-left.title', message: '左箭头标记' }),
        kind: 'arrow-mark-left',
        icon: ArrowBigLeft,
      }),
      named({
        id: 'marker-arrow-right',
        title: () => i18n._({ id: 'drawing.marker-arrow-right.title', message: '右箭头标记' }),
        kind: 'arrow-mark-right',
        icon: ArrowBigRight,
      }),
    ],
  },
  {
    id: 'labels',
    title: () => i18n._({ id: 'drawing.group.labels.title', message: '标签 · 高亮' }),
    tools: [
      named({
        id: 'marker-label',
        title: () => i18n._({ id: 'drawing.marker-label.title', message: '标签' }),
        kind: 'marker-label',
        icon: RectangleEllipsis,
      }),
      named({
        id: 'marker-price-right',
        title: () => i18n._({ id: 'drawing.marker-price-right.title', message: '右侧价格签' }),
        kind: 'marker-price-right',
        icon: PriceMarkRight,
      }),
      named({
        id: 'marker-price-left',
        title: () => i18n._({ id: 'drawing.marker-price-left.title', message: '左侧价格签' }),
        kind: 'marker-price-left',
        icon: PriceMarkLeft,
      }),
      named({
        id: 'price-label',
        title: () => i18n._({ id: 'drawing.price-label.title', message: '价格标签' }),
        kind: 'price-label',
        icon: Tag,
      }),
      named({
        id: 'flag-mark',
        title: () => i18n._({ id: 'drawing.flag-mark.title', message: '旗标' }),
        kind: 'flag-mark',
        icon: Flag,
      }),
      named({
        id: 'highlight-y',
        title: () => i18n._({ id: 'drawing.highlight-y.title', message: '价格带高亮' }),
        kind: 'highlight-y',
        icon: RectangleHorizontal,
      }),
      named({
        id: 'highlight-x',
        title: () => i18n._({ id: 'drawing.highlight-x.title', message: '时间带高亮' }),
        kind: 'highlight-x',
        icon: RectangleVertical,
      }),
    ],
  },
  {
    id: 'text',
    title: () => i18n._({ id: 'drawing.group.text.title', message: '文本' }),
    tools: [
      ...section(SECTION_TEXT_NOTES, [
        ['text', () => i18n._({ id: 'drawing.text.title', message: '文本' }), 'text', Type],
        ['note', () => i18n._({ id: 'drawing.note.title', message: '注释' }), 'note', StickyNote],
        [
          'price-note',
          () => i18n._({ id: 'drawing.price-note.title', message: '价格注释' }),
          'price-note',
          NotepadText,
        ],
        ['pin', () => i18n._({ id: 'drawing.pin.title', message: '图钉' }), 'pin', Pin],
        ['table', () => i18n._({ id: 'drawing.table.title', message: '表格' }), 'table', Table],
        ['callout', () => i18n._({ id: 'drawing.callout.title', message: '标注' }), 'callout', MessageSquare],
        ['comment', () => i18n._({ id: 'drawing.comment.title', message: '评论' }), 'comment', MessageCircle],
        ['signpost', () => i18n._({ id: 'drawing.signpost.title', message: '指示牌' }), 'signpost', Signpost],
      ]),
      ...section(SECTION_CONTENT, [
        ['image', () => i18n._({ id: 'drawing.image.title', message: '图片' }), 'image', ImageIcon],
      ]),
    ],
  },
  // 图标与表情（#1041，照 OpenTrader 的 font-icons 组，工具次序也照它）：三个工具都画引擎的 font-icon，差别只在选字形的那一页。
  {
    id: 'glyphs',
    title: () => i18n._({ id: 'drawing.group.glyphs.title', message: '图标与表情' }),
    tools: [
      named({
        id: 'icon',
        title: () => i18n._({ id: 'drawing.icon.title', message: '图标' }),
        kind: 'font-icon',
        icon: Shapes,
      }),
      named({
        id: 'emoji',
        title: () => i18n._({ id: 'drawing.emoji.title', message: '表情' }),
        kind: 'font-icon',
        icon: Smile,
      }),
      named({
        id: 'sticker',
        title: () => i18n._({ id: 'drawing.sticker.title', message: '贴图' }),
        kind: 'font-icon',
        icon: Sticker,
      }),
    ],
  },
]

export const MEASURE_GROUP: DrawingGroup = {
  id: 'measure',
  title: () => i18n._({ id: 'drawing.group.measure.title', message: '测量与标尺' }),
  tools: [
    named({ id: 'ruler', title: () => i18n._({ id: 'drawing.ruler.title', message: '标尺' }), icon: Ruler }),
    named({
      id: 'price-range',
      title: () => i18n._({ id: 'drawing.price-range.title', message: '价格范围' }),
      kind: 'price-range',
      icon: MoveVertical,
    }),
    named({
      id: 'date-range',
      title: () => i18n._({ id: 'drawing.date-range.title', message: '日期范围' }),
      kind: 'date-range',
      icon: CalendarRange,
    }),
    named({
      id: 'measure',
      title: () => i18n._({ id: 'drawing.measure.title', message: '测量' }),
      kind: 'date-and-price-range',
      icon: Move,
    }),
    // 框选放大（#687，照 TradingView 绘图栏的 Zoom In）：不是绘图，拿着它时图表盖一层 ZoomBox。
    named({
      id: 'zoom-in',
      title: () => i18n._({ id: 'drawing.zoom-in.title', message: '框选放大' }),
      overlay: true,
      icon: ZoomIn,
    }),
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
    const tools = group.tools.filter((tool) => tool.kind || tool.overlay)
    return tools.length ? [{ ...group, tools }] : []
  })
}

const DRAW_ACTION = 'chart.draw.'
/**
 * 快捷键表里的绘图动作（chart.draw.<工具 id>）选哪个工具（#1284）：跟绘图栏一样过 visibleTools，正式构建里藏起来的
 * （还画不了的）工具快捷键不生效，不会选中了只提示「还画不了」；开发构建照旧。不是绘图动作、或不在可见工具里是 null。
 */
export function hotkeyDrawTool(action: string | null, isProd: boolean): string | null {
  if (action === null || !action.startsWith(DRAW_ACTION)) return null
  const id = action.slice(DRAW_ACTION.length)
  return visibleTools(isProd).some((group) => group.tools.some((tool) => tool.id === id)) ? id : null
}

/** 工具的图标；不认识的 id（例如设置里存着已经删掉的光标）画十字线。 */
export const toolIcon = (toolId: string): LucideIcon =>
  [...CURSOR_GROUP.tools, ...ALL_DRAWING_TOOLS].find((tool) => tool.id === toolId)?.icon ?? Crosshair

/** 要先挑字形才能画的工具（选字形的面板先打开哪一页）。 */
export const GLYPH_TOOLS: Readonly<Record<string, 'emoji' | 'sticker' | 'icon'>> = {
  emoji: 'emoji',
  sticker: 'sticker',
  icon: 'icon',
}

/** 工具拿起后图表上的落点提示：画笔类按住拖动画，变长的（折线、路径、Ghost feed）逐点单击、双击结束，其余单击落点。 */
export function placementHint(kind: DrawingKind): string {
  const spec = findOverlaySpec(kind)
  if (spec?.freehand) return i18n._({ id: 'drawing.hint.freehand', message: '按住拖动画' })
  if (spec?.variableLength) return i18n._({ id: 'drawing.hint.variable-length', message: '逐点单击 · 双击结束' })
  return i18n._({ id: 'drawing.hint.click', message: '单击图表落点' })
}
