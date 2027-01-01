// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { hotkeyKeys } from '../../hotkeys/match'
import { COMPARE_LINK, COMPARE_PAIR, isComparePairId } from '../kit/compare-link'
import {
  CalendarDays,
  Bell,
  Camera,
  Copy,
  Download,
  Eye,
  Flame,
  Grid3x3,
  LayoutGrid,
  Layers,
  Link2,
  LayoutTemplate,
  ListTree,
  Maximize,
  Minimize,
  MousePointer2,
  PanelRight,
  Pencil,
  Scaling,
  Settings,
  TableProperties,
  Redo2,
  Undo2,
} from 'lucide-react'
import { parseFrame } from '@katanaview/market/frames'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { symbolCode } from '../kit/symbol/symbol-identity'
import { NEWS_IMPACT_NAMES } from '../kit/news/news-data'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import { useContext } from 'react'
import { LinkMembersContext } from '../kit/link-main'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { sameSymbol } from '../kit/attention'
import { Segmented } from '../../ui/Segmented'
import { Tooltip } from '../../ui/Tooltip'
import { canvasFields, gridFields } from './appearance/canvas-appearance'
import { ChartTypeIcon } from './appearance/ChartTypeIcon'
import { chartTypeEntries } from './appearance/chart-type-menu'
import { goToDateEntry, noData } from './context-menu'
import { ALL_DRAWING_TOOLS, visibleTools } from './drawings/drawings'
import { indicatorDef } from './indicators/indicators'
import {
  AXIS_LABEL,
  BAR_TYPES,
  FOOTPRINT_COLORS,
  FOOTPRINT_CONTENT,
  FOOTPRINT_MODE,
  FOOTPRINT_NAME,
  ORDER_FLOW_MINUTES,
  ORDER_FLOW_SHAPES,
  ORDER_FLOW_TRADES,
  PRICE_MERGE,
  TPO_DISPLAY,
  TPO_PERIODS,
  CHART_TYPES,
  chooseChartType,
  COLOR_HINT,
  CURSORS,
  cursorEntries,
  hideEntries,
  labelOf,
  SCALES,
  timeframeLabel,
  timeZoneOptions,
  toggle,
  checkedIntervalKey,
} from './shared'
import { timeframes } from '../kit/timeframe-presets'
import { replayBlocker } from './replay/replay'
import { currentMode } from '../kit/replay/replay-mode'
import { enterReplay, exitReplay } from './replay/replay-session'
import { ChartStats } from './hud/ChartStats'
import { ReplayTool } from './replay/ReplayTool'
import { TimeframeTool } from './timeframe/TimeframeTool'
import {
  chooseInterval,
  favoriteIntervals,
  INTERVAL_KEY_PATTERN,
  parseInterval,
  shortLabel,
  validIntervalKey,
} from './timeframe/timeframes'
import { INTERVAL_DEFAULTS, intervalKey } from '../kit/chart-interval'
import { BACKTEST_SETTING, BACKTEST_SETTING_LENGTH } from '../kit/order/backtest-setup'
import { confirmAboveField, nativeBracketAttachField } from '../kit/order/confirm-rule'
import { PNL_UNITS } from './trade/position-pnl'
import { DEFAULT_CHART_SLIPPAGE } from './trade/order-layer/cursor-order-preview'
import { bidAskFields, highLowFields, studyLabelFields } from './appearance/axis-values'
import {
  barStyleFields,
  lastPriceFields,
  limitLineFields,
  lineChartFields,
  prevCloseFields,
} from './appearance/style-appearance'
import { statusLineFields } from './hud/status-line'
import { timeAxisFields } from './appearance/time-axis'
import { layerColor, layerDef, layerInputs } from './indicators/studies'
import { pineStrategyLayers, strategyLayers } from './indicators/strategy-overlay'
import { adjustBlocked } from './appearance/adjust-mode'
import { COMPARE_INPUTS, COMPARE_REF, compareActions, compareColorToken, isCompare } from './appearance/compare'
import { PRICE_SIDES, scaleEntries } from './appearance/price-scale'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

// 图表主体不在首屏的关键路径上：先画格子与工具条，主体随后到（整个图表栈 500 KB 以上 gzip）。
const ChartBody = lazyBody(() => import('./ChartBody'), 'ChartBody')
const IndicatorDialog = lazyDialog(() => import('./indicators/IndicatorDialog'), 'IndicatorDialog')
const IndicatorTemplatesDialog = lazyDialog(
  () => import('./indicators/IndicatorTemplatesDialog'),
  'IndicatorTemplatesDialog',
)
const ObjectTreeDialog = lazyDialog(() => import('./ObjectTreeDialog'), 'ObjectTreeDialog')
const DrawingSettingsDialog = lazyDialog(() => import('./drawings/DrawingSettingsDialog'), 'DrawingSettingsDialog')
const GoToDateDialog = lazyDialog(() => import('./timeframe/GoToDateDialog'), 'GoToDateDialog')
const SymbolInfoDialog = lazyDialog(() => import('./SymbolInfoDialog'), 'SymbolInfoDialog')
const ReplayDateDialog = lazyDialog(() => import('./replay/ReplayDateDialog'), 'ReplayDateDialog')
const ReplayTemplatesDialog = lazyDialog(() => import('./replay/ReplayTemplatesDialog'), 'ReplayTemplatesDialog')
const SymbolNoteDialog = lazyDialog(() => import('../kit/symbol/SymbolNoteDialog'), 'SymbolNoteDialog')
const TimeframeDialog = lazyDialog(() => import('./timeframe/TimeframeDialog'), 'TimeframeDialog')
const CustomIntervalDialog = lazyDialog(() => import('./timeframe/CustomIntervalDialog'), 'CustomIntervalDialog')
const CloseDialog = lazyDialog(() => import('../ledger-tables/CloseDialog'), 'CloseDialog')
const OrderConfirmDialog = lazyDialog(() => import('../kit/order/OrderConfirmDialog'), 'OrderConfirmDialog')
const OrderTraceDialog = lazyDialog(() => import('../ledger-tables/OrderTraceDialog'), 'OrderTraceDialog')

// 图表：功能以 ATAS 为底账，工具条在 ATAS X 图表头的基础上并入 OpenMarket（图型、市场统计、隐藏、对象树…），
// 交互和右键照 TradingView / OpenMarket，外观照组件卡。逐项对照见对齐清单「第 1 项 · 图表」。
// 没有行情连接时只显示空态，不画任何样本 K 线。

const drawingRailVisible = (ctx: PanelContext) =>
  ctx.settings.showDrawingRail === true && ctx.settings.railCollapsed !== true

function toggleDrawingRail(ctx: PanelContext) {
  if (ctx.settings.railCollapsed === true) {
    toggle(ctx, 'railCollapsed')
    if (ctx.settings.showDrawingRail === true) return
  }
  toggle(ctx, 'showDrawingRail')
}

/** 图上有几个指标（比较的品种不算）。 */
const indicatorCount = (ctx: PanelContext) => ctx.instance.config.layers.filter((layer) => !isCompare(layer)).length

/** 复权的三种（#460，值同图表包的 Adjust）。 */
const ADJUST_OPTIONS = [
  ['none', msg`不复权`],
  ['forward', msg`前复权`],
  ['backward', msg`后复权`],
] as const
/** 截图菜单（照 TradingView 顶栏相机按钮的菜单：Download image、Copy image）：下载 PNG，或把同一张图复制进剪贴板。 */
const screenshotEntries = (ctx: PanelContext): MenuEntry[] => [
  {
    type: 'item',
    label: t`下载图片`,
    icon: <Download />,
    keys: hotkeyKeys('chart.screenshot'),
    onSelect: () => void import('./LiveChart').then((module) => module.saveScreenshot(ctx)),
  },
  {
    type: 'item',
    label: t`复制图片`,
    icon: <Copy />,
    onSelect: () => void import('./LiveChart').then((module) => module.copyScreenshot(ctx)),
  },
]

const WHEEL_MODES = [
  ['zoom', msg`缩放`],
  ['scroll', msg`平移`],
  ['zoomXY', msg`两轴同缩`],
] as const

const BUTTON_MODES = [
  ['always', msg`总是`],
  ['hover', msg`悬停`],
  ['hidden', msg`隐藏`],
] as const

const INTRADAY_DAY_OPTIONS = [
  ['1', msg`1 日`],
  ['3', msg`3 日`],
  ['5', msg`5 日`],
  ['10', msg`10 日`],
  ['20', msg`20 日`],
] as const

const fields: FieldSpec[] = [
  {
    key: 'barType',
    label: msg`柱类型`,
    tab: 'interval',
    type: 'enum',
    default: INTERVAL_DEFAULTS.barType,
    options: BAR_TYPES,
    sync: 'interval',
  },
  {
    key: 'timeframe',
    label: msg`时间框架`,
    tab: 'interval',
    type: 'enum',
    default: INTERVAL_DEFAULTS.timeframe,
    // 取的时候才翻译：设置页每次渲染都读，换语言跟得上。
    get options() {
      return timeframes()
    },
    accepts: (id) => parseFrame(id) !== null,
    sync: 'interval',
  },
  {
    key: 'barSize',
    label: msg`非时间柱大小`,
    hint: msg({ message: '单位随柱类型：笔数、成交量或最小价位数', context: 'tooltip' }),
    tab: 'source',
    type: 'number',
    default: INTERVAL_DEFAULTS.barSize,
    min: 1,
    max: 1_000_000,
    sync: 'interval',
    tip: msg({
      message: '单位：Tick 是笔数，Volume、Delta 是成交量，新价线是线数，其余是最小价位数',
      context: 'tooltip',
    }),
  },
  {
    key: 'boxPercent',
    label: msg`格子按价格百分比`,
    hint: msg({ message: '只对砖形图、卡吉图、点数图；0 表示按最小价位数', context: 'tooltip' }),
    tab: 'source',
    type: 'number',
    default: 0,
    min: 0,
    max: 100,
    step: 0.1,
    unit: '%',
    disabledWhen: (settings) => !['renko', 'kagi', 'pnf'].includes(String(settings.barType)),
    sync: 'interval',
    tip: msg({
      message: '大于 0 时格子按价格的百分比定，每个 UTC 日按首笔成交价换算，盖过非时间柱大小',
      context: 'tooltip',
    }),
  },
  {
    key: 'reversalValue',
    label: msg({ message: '回撤', context: 'Reversal 柱' }),
    hint: msg({ message: 'Reversal 柱：走出 Probe 后回撤多少个最小价位收柱', context: 'tooltip' }),
    tab: 'source',
    type: 'number',
    default: INTERVAL_DEFAULTS.reversalValue,
    min: 1,
    max: 1_000_000,
    sync: 'interval',
    tip: msg({ message: 'Reversal 柱的 Value：走出 Probe 后回撤多少个最小价位收柱', context: 'tooltip' }),
  },
  {
    key: 'lineBreakMinutes',
    label: msg`时间柱（分钟）`,
    hint: msg({ message: '新价线图表柱：取每根几分钟的时间柱的收盘价画线', context: 'tooltip' }),
    tab: 'source',
    type: 'number',
    default: INTERVAL_DEFAULTS.lineBreakMinutes,
    min: 1,
    max: 1440,
    sync: 'interval',
    tip: msg({
      message: '新价线用每根几分钟的时间柱收盘价画线，没有格子大小，逐笔上每跳动一次就是一根新线',
      context: 'tooltip',
    }),
  },
  {
    key: 'pnfReversal',
    label: msg`反转格数`,
    hint: msg({ message: '点数图柱：价格反向走几格换一列，经典是 3 格', context: 'tooltip' }),
    tab: 'source',
    type: 'number',
    default: INTERVAL_DEFAULTS.pnfReversal,
    min: 1,
    max: 1_000_000,
    sync: 'interval',
    tip: msg({ message: '点数图柱：价格反向走多少格换一列（经典是 3 格反转）', context: 'tooltip' }),
  },
  {
    key: 'loadDays',
    label: msg`加载天数`,
    hint: msg({ message: '非时间柱从逐笔建，今天从 0 点（UTC）算起', context: 'tooltip' }),
    tab: 'source',
    type: 'number',
    default: 1,
    min: 1,
    max: 30,
    sync: 'interval',
    tip: msg({ message: '非时间柱从逐笔建，加载几天的逐笔；今天从 UTC 0 点算起', context: 'tooltip' }),
  },
  {
    key: 'priceMerge',
    label: msg`价位合并`,
    hint: msg({ message: '几个最小价位并成一档', context: 'tooltip' }),
    tab: 'source',
    type: 'enum',
    default: '1',
    options: PRICE_MERGE,
    tip: msg({
      message: '放大最小价位：逐笔柱、足迹和订单流指标按放大后的价位汇总，K 线价格也落在新价位上',
      context: 'tooltip',
    }),
  },
  {
    key: 'inferSide',
    label: msg`补推主动方向`,
    hint: msg({ message: '数据源没给主动方向的成交，按买卖价、再按价格变动补推；方向含推断', context: 'tooltip' }),
    tab: 'source',
    type: 'bool',
    default: false,
    tip: msg({
      message: '数据源没给方向，按成交价贴近买一还是卖一推断，平价沿上一笔；推断方向不是交易所的，默认关',
      context: 'tooltip',
    }),
  },
  {
    key: 'adjust',
    label: msg`复权`,
    hint: msg({ message: '前复权：最新价不变；后复权：最早的价不变', context: 'tooltip' }),
    tab: 'source',
    type: 'enum',
    default: 'none',
    options: ADJUST_OPTIONS,
    needs: 'adjust',
    tip: msg({
      message: '除权除息前的价按比例调整，和后面的接得上，只对时间柱有效；数据源不支持时没有这一项',
      context: 'tooltip',
    }),
  },
  {
    key: 'favoriteTimeframes',
    label: msg`收藏的时间框架`,
    tab: 'interval',
    type: 'list',
    default: ['M5', 'H1', 'D'],
    pattern: INTERVAL_KEY_PATTERN,
    valid: validIntervalKey,
    max: 30,
    tip: msg({
      message: '时间柱写周期 M5，非时间柱写种类：大小如 range:100，Alt+数字键切前十个',
      context: 'tooltip',
    }),
  },

  {
    key: 'scaleMode',
    label: msg`缩放`,
    tab: 'pane',
    type: 'enum',
    default: 'auto',
    options: [
      ['auto', msg`自动`],
      ['manual', msg`手动`],
    ],
  },
  {
    key: 'panePadding',
    label: msg`窗格内边距`,
    tab: 'pane',
    type: 'number',
    default: 8,
    min: 0,
    max: 40,
    unit: 'px',
  },
  {
    key: 'rightMarginBars',
    label: msg`右侧留白`,
    tab: 'pane',
    type: 'number',
    default: 5,
    min: 0,
    max: 200,
    unit: msg`根`,
  },
  { key: 'marginTop', label: msg`上边距`, tab: 'pane', type: 'number', default: 5, min: 0, max: 50, unit: '%' },
  { key: 'marginBottom', label: msg`下边距`, tab: 'pane', type: 'number', default: 5, min: 0, max: 50, unit: '%' },
  { key: 'lockCursor', label: msg`锁定纵向光标`, tab: 'pane', type: 'bool', default: false },
  {
    key: 'showDataWindow',
    label: msg`数据窗口`,
    hint: msg({ message: '图右侧停靠一栏读数：十字线那一根的开高低收与各指标的值', context: 'tooltip' }),
    tab: 'pane',
    type: 'bool',
    default: false,
    tip: msg({
      message: '右侧读数栏显示十字线所在那根的开高低收、涨跌、量、比较品种和指标值；没有十字线时读最新一根',
      context: 'tooltip',
    }),
  },
  // 图上策略的回测设置（kit/order/backtest-setup.ts，JSON）：回测面板改它，不进设置窗，也不进撤销。
  {
    key: BACKTEST_SETTING,
    label: msg`策略回测`,
    tab: 'layout',
    type: 'text',
    default: '',
    maxLength: BACKTEST_SETTING_LENGTH,
    noHistory: true,
  },
  // 最大化的副图（图层 id，空是没有）：图上点按钮存在这里。tab 不在 tabs 里，不进设置窗；折叠存在图层上，先后就是图层的先后。
  { key: 'maximizedPane', label: msg`最大化的窗格`, tab: 'layout', type: 'text', default: '', maxLength: 64 },

  {
    key: 'precision',
    label: msg`价格精度`,
    tab: 'source',
    type: 'enum',
    default: 'auto',
    options: [
      ['auto', msg`自动`],
      ['0', '1'],
      ['1', '0.1'],
      ['2', '0.01'],
      ['3', '0.001'],
      ['4', '0.0001'],
      ['5', '0.00001'],
      ['6', '0.000001'],
    ],
  },
  {
    key: 'countdown',
    label: msg`K 线倒计时`,
    hint: msg({ message: '现价标签下面一行，写离收柱还有多久', context: 'tooltip' }),
    tab: 'source',
    type: 'bool',
    default: true,
    tip: msg({
      message: '现价标签下面一行，时间柱写离收柱还有多久，非时间柱写还差几笔、多少量、几跳',
      context: 'tooltip',
    }),
  },
  { key: 'priceLine', label: msg`现价线`, tab: 'source', type: 'bool', default: true },
  { key: 'weekendFilter', label: msg`过滤周末`, tab: 'source', type: 'bool', default: false },
  {
    key: 'lightCharts',
    label: msg`轻量图表`,
    tab: 'source',
    type: 'bool',
    default: false,
    tip: msg({ message: '关闭热力层与装饰动画，给没有独显的机器', context: 'tooltip' }),
  },

  { key: 'chartType', label: msg`图表类型`, tab: 'style', type: 'enum', default: 'candles', options: CHART_TYPES },
  // 分时看几个交易日（K16，#2671）：只在分时模式下起作用，在底栏的「1日 / 3日 / 5日」里改，设置页里不列。
  {
    key: 'intradayDays',
    label: msg`分时天数`,
    tab: 'interval',
    type: 'enum',
    default: '1',
    options: INTRADAY_DAY_OPTIONS,
  },
  // 看哪一个交易日（YYYY-MM-DD，空串是最近一个交易日）：日线图上点一根 K 线写它，分时图转到那一天；
  // 走 tradeDate 同步通道，同一联动组的图表跟着换（跟 A 股看板的交易日是同一个通道，各按自己的种类同步）。
  {
    key: 'tradeDate',
    label: msg`交易日`,
    tab: 'interval',
    type: 'text',
    default: '',
    maxLength: 10,
    sync: 'tradeDate',
  },
  // 多股对比的成员（复盘吧 Z97，#3005，kit/compare-link.ts）：同一页里的成员跨品种同步十字线时刻、可见时间范围与交易日。
  // 由「多股对比」一键排出的图带上；设置页里不列（interval 页签不在 tabs 里），在多股对比条上开关时间同步。
  {
    key: COMPARE_LINK,
    label: msg`多股对比成员`,
    tab: 'interval',
    type: 'bool',
    default: false,
  },
  {
    // 同一只股票那一对图的标记（kit/compare-link.ts），同上不在设置页里列。
    key: COMPARE_PAIR,
    label: msg`多股对比的哪一对`,
    tab: 'interval',
    type: 'enum',
    default: '',
    options: [['', msg`无`]],
    accepts: isComparePairId,
  },
  {
    key: 'favoriteChartTypes',
    label: msg`收藏的图表类型`,
    tab: 'chartType',
    type: 'multi',
    default: [],
    options: CHART_TYPES,
  },
  { key: 'upBody', label: msg`上涨实体`, tab: 'style', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'downBody', label: msg`下跌实体`, tab: 'style', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'upBorder', label: msg`上涨边框`, tab: 'style', type: 'color', default: '' },
  { key: 'downBorder', label: msg`下跌边框`, tab: 'style', type: 'color', default: '' },
  { key: 'upWick', label: msg`上涨影线`, tab: 'style', type: 'color', default: '' },
  { key: 'downWick', label: msg`下跌影线`, tab: 'style', type: 'color', default: '' },
  // 线类图的颜色与线宽（字段与映射在 style-appearance.ts）。
  ...lineChartFields,
  // K 线着色方式、美国线、读数与成交量颜色（style-appearance.ts）。
  ...barStyleFields,
  {
    key: 'grid',
    label: msg`网格`,
    tab: 'style',
    type: 'enum',
    default: 'both',
    options: [
      ['both', msg`纵横`],
      ['horizontal', msg`仅横线`],
      ['vertical', msg`仅竖线`],
      ['none', msg`无`],
    ],
  },
  ...gridFields,
  {
    key: 'backgroundMode',
    label: msg`背景类型`,
    tab: 'style',
    type: 'enum',
    default: 'solid',
    options: [
      ['solid', msg`纯色`],
      ['gradient', msg`渐变`],
    ],
    tip: msg({
      message: '渐变时背景从上到下由背景色渐变到背景渐变下端，坐标轴底色跟着变，除非单独设了坐标轴背景',
      context: 'tooltip',
    }),
  },
  {
    key: 'background',
    label: msg`背景`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({ message: '渐变时是上端的颜色', context: 'tooltip' }),
  },
  {
    key: 'backgroundEnd',
    label: msg`背景渐变下端`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({ message: '背景类型选「渐变」才看得到；留空用主题的次级底色', context: 'tooltip' }),
  },
  {
    key: 'maxima',
    label: msg`极值标注`,
    tab: 'style',
    type: 'enum',
    default: 'basic',
    options: [
      ['off', msg`关`],
      ['basic', msg`最高最低`],
      ['advanced', msg`波段高低点`],
    ],
    tip: msg({ message: '可见范围的最高最低价，或每个波段的高低点与涨跌幅', context: 'tooltip' }),
  },
  {
    key: 'cursor',
    label: msg`鼠标`,
    tab: 'style',
    type: 'enum',
    default: 'crosshair',
    options: CURSORS,
    tip: msg({
      message: '十字线模式画十字线；圆点和箭头换成指针，不画十字线；橡皮擦点哪个绘图删哪个，也不画十字线',
      context: 'tooltip',
    }),
  },
  {
    key: 'valuesTooltip',
    label: msg`长按显示数值浮窗`,
    tab: 'style',
    type: 'bool',
    default: true,
    // 照 TradingView 的浮动数据窗开关（帮助中心 support/solutions/43000759580：在左侧工具栏的光标类型菜单里开关，2026-10-24 读）；英文原名「待核对」。
    tip: msg({
      message: '按住左键光标下方出现浮动数据窗：十字线那根的时间、开高低收、涨跌、量和指标值，松开就收',
      context: 'tooltip',
    }),
  },
  {
    key: 'showVolume',
    label: msg`成交量`,
    tab: 'style',
    type: 'bool',
    default: true,
    tip: msg({ message: '图下方的成交量柱；图例里写不写量在「状态栏」页', context: 'tooltip' }),
  },
  {
    key: 'volumeHeight',
    label: msg`成交量高度`,
    tab: 'style',
    type: 'number',
    default: 20,
    min: 5,
    max: 50,
    unit: '%',
  },
  { key: 'volumeMa', label: msg`成交量均线`, tab: 'style', type: 'bool', default: false },
  { key: 'heatmapLayer', label: msg`订单簿热力层`, tab: 'style', type: 'bool', default: false },

  // 状态栏：图例显示什么（字段与映射在 status-line.ts）。
  ...statusLineFields,

  // 画布：十字线样式、窗格分隔线、品种水印、坐标轴文字（字段与映射在 canvas-appearance.ts）。
  ...canvasFields,
  // 图上的按钮（照 TradingView 的 Canvas › Buttons，排在画布页的最后）。
  {
    key: 'navButtons',
    label: msg`导航按钮`,
    tab: 'canvas',
    type: 'enum',
    default: 'hover',
    options: BUTTON_MODES,
    tip: msg({ message: '图下方的缩小、放大、向左滚、向右滚和重置视图，悬停指针在图上才出现', context: 'tooltip' }),
  },
  {
    key: 'paneButtons',
    label: msg`窗格按钮`,
    tab: 'canvas',
    type: 'enum',
    default: 'hover',
    options: BUTTON_MODES,
    tip: msg({ message: '副图右上角的上移、下移、折叠和最大化，悬停只在指针所在的那一格出现', context: 'tooltip' }),
  },
  {
    key: 'wheelMode',
    label: msg`鼠标滚轮`,
    tab: 'canvas',
    type: 'enum',
    default: 'zoom',
    options: WHEEL_MODES,
    tip: msg({
      message: '滚轮缩放时间轴，左右滚是平移，按住 Ctrl 再滚才缩放；两轴同缩时价格轴按同样倍数缩放',
      context: 'tooltip',
    }),
  },

  { key: 'priceScale', label: msg`价格轴`, tab: 'priceAxis', type: 'enum', default: 'normal', options: SCALES },
  { key: 'invertScale', label: msg`反转`, tab: 'priceAxis', type: 'bool', default: false },
  { key: 'autoScale', label: msg`自动缩放`, tab: 'priceAxis', type: 'bool', default: true },
  {
    key: 'lockPriceRatio',
    label: msg`锁定价格与 K 线比例`,
    tab: 'priceAxis',
    type: 'bool',
    default: false,
    tip: msg({
      message: '缩放时间轴时价格范围跟着变，纵横比不变；锁定后自动缩放不起作用，拖价格轴改的是锁住的比例',
      context: 'tooltip',
    }),
  },
  {
    key: 'scalePriceOnly',
    label: msg`只按主图缩放`,
    tab: 'priceAxis',
    type: 'bool',
    default: false,
    tip: msg({
      message: '价格轴的范围只看主序列的 K 线，不把指标、比较品种和其他东西算进去',
      context: 'tooltip',
    }),
  },
  {
    key: 'priceScaleSide',
    label: msg`价格轴位置`,
    tab: 'priceAxis',
    type: 'enum',
    default: 'right',
    options: PRICE_SIDES,
  },
  { key: 'linkPriceAxis', label: msg`链接价格轴`, tab: 'priceAxis', type: 'bool', default: false },
  // 商品代码（最新价的名称、标签、横线）、现价线的颜色与线型（字段与映射在 style-appearance.ts）。
  ...lastPriceFields,
  // 前一天收盘的标签、横线与颜色（字段在 style-appearance.ts）。
  ...prevCloseFields,
  // 指标和财务数据、高点和低点（加颜色）、Bid 和 Ask（加两个颜色）：多选下拉（字段在 axis-values.ts）。
  ...studyLabelFields,
  ...highLowFields,
  ...bidAskFields,
  { key: 'axisCountdown', label: msg`倒计时`, tab: 'priceAxis', type: 'enum', default: 'label', options: AXIS_LABEL },
  // 涨跌停价线（A 股等有涨跌幅的品种才显示，字段在 style-appearance.ts，画法在 limit-lines.ts）。
  ...limitLineFields,
  {
    key: 'plusButton',
    label: msg`加号按钮`,
    hint: msg({
      message: '鼠标在图上时，价格轴边上那一价旁的 + 可以加提醒，回放交易时也能挂单',
      context: 'tooltip',
    }),
    tab: 'priceAxis',
    type: 'bool',
    default: true,
  },

  {
    key: 'timezone',
    label: msg`时区`,
    tab: 'timeAxis',
    type: 'enum',
    default: 'global',
    get options() {
      return timeZoneOptions()
    },
    tip: msg({
      message: '跟随全局用设置中选的时区，交易所用品种所在交易所时区；日线及以上按交易日标日期，不随时区变',
      context: 'tooltip',
    }),
  },
  {
    key: 'sessionBreaks',
    label: msg`时段分隔线`,
    tab: 'timeAxis',
    type: 'bool',
    default: false,
    tip: msg({
      message: '日内周期在每个日界画一条竖线，日线及以上不画；日界按 UTC 0 点切，不随时区变',
      context: 'tooltip',
    }),
  },
  // 时间标签的星期、日期格式、小时制（字段与映射在 time-axis.ts）。
  ...timeAxisFields,

  {
    key: 'footprintContent',
    group: msg`显示`,
    label: msg({ message: '内容', context: '足迹' }),
    tab: 'footprint',
    type: 'enum',
    default: 'bidAsk',
    options: FOOTPRINT_CONTENT,
  },
  {
    key: 'footprintMode',
    group: msg`显示`,
    label: msg`显示方式`,
    tab: 'footprint',
    type: 'enum',
    default: 'fullRow',
    options: FOOTPRINT_MODE,
  },
  {
    key: 'footprintColors',
    group: msg`显示`,
    label: msg`配色`,
    tab: 'footprint',
    type: 'enum',
    default: 'delta',
    options: FOOTPRINT_COLORS,
  },
  { key: 'footprintBorders', group: msg`显示`, label: msg`簇边框`, tab: 'footprint', type: 'bool', default: false },
  {
    key: 'footprintAutoScale',
    group: msg`行`,
    label: msg`自动行高`,
    tab: 'footprint',
    type: 'bool',
    default: true,
    tip: msg({
      message: '按画面上一行至少多高，自己挑几个最小价位并一行（1、2、5、10…）',
      context: 'tooltip',
    }),
  },
  {
    key: 'footprintScale',
    group: msg`行`,
    label: msg`每行几个最小价位`,
    tab: 'footprint',
    type: 'number',
    default: 1,
    min: 1,
    max: 100_000,
    tip: msg({ message: '关了自动行高时用', context: 'tooltip' }),
  },
  {
    key: 'footprintValueArea',
    group: msg`显示`,
    label: msg`价值区（70%）`,
    tab: 'footprint',
    type: 'bool',
    default: true,
    tip: msg({ message: '在每根柱左边画一道竖条，标出成交量占七成的那段价位', context: 'tooltip' }),
  },
  {
    key: 'pocHighlight',
    group: msg`显示`,
    label: msg`高亮最大簇（POC）`,
    tab: 'footprint',
    type: 'bool',
    default: true,
  },
  { key: 'imbalance', group: msg`失衡`, label: msg`失衡高亮`, tab: 'footprint', type: 'bool', default: true },
  {
    key: 'imbalanceRate',
    group: msg`失衡`,
    label: msg`失衡比例`,
    tab: 'footprint',
    type: 'number',
    default: 150,
    min: 100,
    max: 1000,
    unit: '%',
  },
  {
    key: 'imbalanceVolumeFilter',
    group: msg`失衡`,
    label: msg`失衡最小成交量`,
    tab: 'footprint',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000,
  },
  {
    key: 'imbalanceMinDiff',
    group: msg`失衡`,
    label: msg`失衡最小差值`,
    tab: 'footprint',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000,
  },
  {
    key: 'imbalanceIgnoreZero',
    group: msg`失衡`,
    label: msg`忽略零值价位`,
    tab: 'footprint',
    type: 'bool',
    default: true,
  },
  { key: 'imbalanceBold', group: msg`失衡`, label: msg`失衡数值加粗`, tab: 'footprint', type: 'bool', default: false },
  {
    key: 'additionalFootprint',
    group: msg`叠加`,
    label: msg`叠加第二足迹`,
    tab: 'footprint',
    type: 'bool',
    default: false,
    tip: msg({
      message: '同一根柱上再按另一种显示方式画一层，画在第一层上面',
      context: 'tooltip',
    }),
  },
  {
    key: 'additionalMode',
    group: msg`叠加`,
    label: msg`第二足迹 · 显示方式`,
    tab: 'footprint',
    type: 'enum',
    default: 'volumeProfile',
    options: FOOTPRINT_MODE,
  },
  {
    key: 'additionalColors',
    group: msg`叠加`,
    label: msg`第二足迹 · 配色`,
    tab: 'footprint',
    type: 'enum',
    default: 'solid',
    options: FOOTPRINT_COLORS,
  },
  {
    key: 'additionalContent',
    group: msg`叠加`,
    label: msg`第二足迹 · 内容`,
    tab: 'footprint',
    type: 'enum',
    default: 'none',
    options: FOOTPRINT_CONTENT,
  },

  {
    key: 'tpoPeriod',
    group: msg`时段`,
    label: msg`一个轮廓多长`,
    tab: 'tpo',
    type: 'enum',
    default: 'day',
    options: TPO_PERIODS,
    tip: msg({
      message: '日按 UTC，周从周一起，月从 1 号起；选长一些就是把几天合成一个轮廓',
      context: 'tooltip',
    }),
  },
  {
    key: 'tpoSessionStart',
    group: msg`时段`,
    label: msg`日、周从几点开始（UTC）`,
    tab: 'tpo',
    type: 'number',
    default: 0,
    min: 0,
    max: 23,
  },
  {
    key: 'tpoInitialBalance',
    group: msg`时段`,
    label: msg`初始平衡（开头几块）`,
    tab: 'tpo',
    type: 'number',
    default: 2,
    min: 0,
    max: 50,
    tip: msg({ message: '在轮廓左边画一道竖线，标出开头几块的高低；0 不画', context: 'tooltip' }),
  },
  {
    key: 'tpoDisplay',
    group: msg`显示`,
    label: msg`写字母还是画色块`,
    tab: 'tpo',
    type: 'enum',
    default: 'letters',
    options: TPO_DISPLAY,
    tip: msg({ message: '字母写不下时画色块', context: 'tooltip' }),
  },
  {
    key: 'tpoSplit',
    group: msg`显示`,
    label: msg`拆开（每块放在自己的时间上）`,
    tab: 'tpo',
    type: 'bool',
    default: false,
    tip: msg({ message: '默认合并成轮廓，从时段开始往右排', context: 'tooltip' }),
  },
  {
    key: 'tpoValueArea',
    group: msg`显示`,
    label: msg`价值区`,
    tab: 'tpo',
    type: 'number',
    default: 70,
    min: 1,
    max: 100,
    unit: '%',
    tip: msg({ message: '按 TPO 数算，价值区外的字母淡一些', context: 'tooltip' }),
  },
  {
    key: 'tpoAutoRows',
    group: msg`行`,
    label: msg`自动行高`,
    tab: 'tpo',
    type: 'bool',
    default: true,
    tip: msg({ message: '按画面上一行至少多高，自己挑几个最小价位并一行（1、2、5、10…）', context: 'tooltip' }),
  },
  {
    key: 'tpoRows',
    group: msg`行`,
    label: msg`每行几个最小价位`,
    tab: 'tpo',
    type: 'number',
    default: 1,
    min: 1,
    max: 100_000,
    tip: msg({ message: '关了自动行高时用', context: 'tooltip' }),
  },

  {
    key: 'orderFlowTrades',
    group: msg({ message: '成交', context: 'Order Flow' }),
    label: msg({ message: '成交', context: 'Order Flow' }),
    tab: 'orderFlow',
    type: 'enum',
    default: 'cumulative',
    options: ORDER_FLOW_TRADES,
    tip: msg({
      message: '合并：同一毫秒、同一方向连着的几笔当成一张单画成一个，和磁带一致',
      context: 'tooltip',
    }),
  },
  {
    key: 'orderFlowMinutes',
    group: msg({ message: '成交', context: 'Order Flow' }),
    label: msg`加载最近`,
    tab: 'orderFlow',
    type: 'enum',
    default: '15',
    options: ORDER_FLOW_MINUTES,
    tip: msg({ message: '一笔一根，柱很多：只取最近这么久的逐笔，之后实时接着来', context: 'tooltip' }),
  },
  {
    key: 'orderFlowMinVolume',
    group: msg({ message: '成交', context: 'Order Flow' }),
    label: msg`大单起点（量）`,
    tab: 'orderFlow',
    type: 'number',
    default: 0,
    min: 0,
    max: 1e12,
    tip: msg({
      message: '量到这个数就画一个写着量的大圆；0 是自动，按这些笔的平均量 5 倍画，跟磁带大单一样',
      context: 'tooltip',
    }),
  },
  {
    key: 'orderFlowShape',
    group: msg`显示`,
    label: msg`形状`,
    tab: 'orderFlow',
    type: 'enum',
    default: 'circles',
    options: ORDER_FLOW_SHAPES,
  },
  {
    key: 'orderFlowSize',
    group: msg`显示`,
    label: msg`大圆比字宽出`,
    tab: 'orderFlow',
    type: 'number',
    default: 10,
    min: 1,
    max: 200,
    unit: 'px',
  },
  { key: 'orderFlowSmall', group: msg`显示`, label: msg`小单画成点`, tab: 'orderFlow', type: 'bool', default: true },
  {
    key: 'orderFlowLine',
    group: msg`显示`,
    label: msg`把各笔的价连成线`,
    tab: 'orderFlow',
    type: 'bool',
    default: true,
  },

  {
    key: 'orderQty',
    label: msg`数量`,
    tab: 'trading',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000,
    tip: msg({
      message: '图上买卖条中间的数量框改的就是它；留 0 用品种的默认数量',
      context: 'tooltip',
    }),
  },
  { key: 'chartClickTrading', label: msg`图上点击下单`, tab: 'trading', type: 'bool', default: false },
  {
    key: 'chartClickMode',
    label: msg`点击方式`,
    tab: 'trading',
    type: 'enum',
    default: 'auto',
    options: [
      ['auto', msg`自动识别`],
      ['fixed', msg`左键买、右键卖`],
    ],
  },
  {
    key: 'chartStopType',
    label: msg`止损单类型`,
    tab: 'trading',
    type: 'enum',
    default: 'stop',
    options: [
      ['stop', msg`止损`],
      ['stop_limit', msg`止损限价`],
    ],
  },
  {
    key: 'chartSlippage',
    label: msg`滑点`,
    tab: 'trading',
    type: 'number',
    default: DEFAULT_CHART_SLIPPAGE,
    min: 0,
    step: 1,
    unit: msg`跳`,
  },
  { key: 'showTradingPanel', label: msg`交易面板`, tab: 'trading', type: 'bool', default: false },
  confirmAboveField('trading'),
  nativeBracketAttachField('trading'),
  {
    key: 'positionAccount',
    label: msg`仓位账户`,
    tab: 'trading',
    type: 'enum',
    default: 'auto',
    options: [['auto', msg`自动`]],
    accounts: 'position-lines',
    accepts: (value) => value.length > 0 && value.length <= 80,
    tip: msg({
      message: '同一品种多个账户持仓时选画哪个账户的仓位线；自动：回放画回放账户，平时画第一个有仓账户',
      context: 'tooltip',
    }),
  },
  {
    key: 'reverseButton',
    label: msg`反手按钮`,
    tab: 'trading',
    type: 'bool',
    default: true,
    tip: msg({ message: '仓位线左边的 ⇅，点一下反手；仓位超过确认门槛时先弹确认。', context: 'tooltip' }),
  },
  // 仓位线的显隐、偏移、颜色（#1732 F5，照 ATAS Trading settings › Position：Visibility、Offset、Text Color、Background、
  // Positive / Negative PnL，help.atas.net trading-settings，2026-11-10 读自 #1732 调研第 28 行）
  {
    key: 'positionVisible',
    label: msg`仓位线`,
    tab: 'trading',
    type: 'enum',
    default: 'show',
    options: [
      ['show', msg`显示`],
      ['hide', msg`隐藏`],
      ['panel', msg`开着交易面板时显示`],
    ],
    tip: msg({
      message: '图上画不画仓位线（连同它的标签条与 ⇅、✕）。止盈止损、挂单线不受这一项管。',
      context: 'tooltip',
    }),
  },
  {
    key: 'positionOffset',
    label: msg`仓位标签偏移`,
    tab: 'trading',
    type: 'number',
    default: 0,
    min: 0,
    // 上限 400 像素：常见图宽下绘图区的一半左右，再远就看不出标签属于哪条线；属手感，用户可再提
    max: 400,
    tip: msg({ message: '仓位线的标签条离价格轴再挪开多少像素。', context: 'tooltip' }),
  },
  { key: 'positionColor', label: msg`仓位线颜色`, tab: 'trading', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'positionBackground', label: msg`仓位标签底色`, tab: 'trading', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'positionUp', label: msg`仓位盈利色`, tab: 'trading', type: 'color', default: '', tip: COLOR_HINT },
  { key: 'positionDown', label: msg`仓位亏损色`, tab: 'trading', type: 'color', default: '', tip: COLOR_HINT },
  {
    key: 'showExecutions',
    label: msg`成交标记`,
    tab: 'trading',
    type: 'bool',
    default: true,
    tip: msg({
      message: '图上画台账里这个品种的成交：买入蓝色上箭头，卖出红色下箭头。',
      context: 'tooltip',
    }),
  },
  {
    key: 'showExecutionLabels',
    label: msg`成交标签`,
    tab: 'trading',
    type: 'bool',
    default: false,
    tip: msg({
      message: '在实心箭头旁显示方向和数量。悬停可看成交价。',
      context: 'tooltip',
    }),
  },
  {
    key: 'tradesAccount',
    label: msg`成交与委托账户`,
    tab: 'trading',
    type: 'enum',
    default: 'all',
    options: [['all', msg`全部账户`]],
    accounts: 'unarchived',
    accepts: (value) => value.length > 0 && value.length <= 80,
    tip: msg({
      message: '成交箭头和挂单画全部还是只看一个账户在这里选；回放时只画回放账户，挂单只读，不能拖也不能撤',
      context: 'tooltip',
    }),
  },
  {
    key: 'positionPnl',
    label: msg`仓位盈亏显示`,
    tab: 'trading',
    type: 'enum',
    default: 'money',
    options: PNL_UNITS,
    tip: msg({
      message: '仓位线盈亏：金额、跳数（价差÷最小价位）或百分比（价差÷开仓均价），点仓位标签也能切换',
      context: 'tooltip',
    }),
  },
  {
    key: 'bracketPnl',
    label: msg`止盈止损盈亏显示`,
    tab: 'trading',
    type: 'enum',
    default: 'money',
    options: PNL_UNITS,
    tip: msg({
      message: '止盈、止损线上写的是：成交在那个价上会赚或亏多少，单位和上一项一样可以选。',
      context: 'tooltip',
    }),
  },

  // 边栏（#2554，2026-12-02 用户定：图表「应该能设定成无边框」）：左侧绘图栏与底部区间条收不收。
  // 自动 = 图表那格小了就收起（门槛在 ChartBody 的 useSmallChart）；收起时不改「显示绘图栏」的值。
  {
    key: 'chrome',
    label: msg`边栏`,
    tab: 'pane',
    type: 'enum',
    default: 'auto',
    options: [
      ['auto', msg`自动`],
      ['full', msg`都显示`],
      ['bare', msg`都收起`],
    ],
    tip: msg({
      message: '左侧栏和底部区间条，自动时这一格小时收起，都收起时不画；收起后点标题栏绘制对象进画线工具',
      context: 'tooltip',
    }),
  },
  { key: 'showDrawingRail', label: msg`显示绘图栏`, tab: 'drawing', type: 'bool', default: true },
  { key: 'railCollapsed', label: msg`收起绘图栏`, tab: 'drawing', type: 'bool', default: false },
  {
    key: 'magnet',
    label: msg`磁吸`,
    tab: 'drawing',
    type: 'enum',
    default: 'off',
    options: [
      ['off', msg`关`],
      ['weak', msg`弱`],
      ['strong', msg`强`],
    ],
    tip: msg({
      message: '十字线和画图点都吸所指柱的开高低收，线类图只吸收盘价；弱时在 10px 内吸，强时吸最近的',
      context: 'tooltip',
    }),
  },
  {
    key: 'magnetRadius',
    label: msg`磁吸范围`,
    hint: msg({ message: '只影响画图落点的吸附，十字线不变', context: 'tooltip' }),
    tab: 'drawing',
    type: 'number',
    default: 50,
    min: 10,
    max: 100,
    unit: 'px',
    disabledWhen: (settings) => settings.magnet !== 'weak',
    tip: msg({
      message: '弱磁吸时，落点和锚点离高低收不到设定像素才吸；十字线固定 10px，磁吸关或强时不起作用',
      context: 'tooltip',
    }),
  },
  {
    key: 'snapToIndicators',
    label: msg`吸附到指标`,
    hint: msg({ message: '画图落点也吸到主图上的均线、布林带等；十字线不变', context: 'tooltip' }),
    tab: 'drawing',
    type: 'bool',
    default: false,
    disabledWhen: (settings) => settings.magnet !== 'weak' && settings.magnet !== 'strong',
    tip: msg({
      message: '磁吸开时落点和锚点吸主图指标离指针最近的值，弱时受磁吸范围限制；副图指标不算，关时不起作用',
      context: 'tooltip',
    }),
  },
  { key: 'keepDrawing', label: msg`保持绘图模式`, tab: 'drawing', type: 'bool', default: false },
  { key: 'lockDrawings', label: msg`锁定全部绘图`, tab: 'drawing', type: 'bool', default: false },
  { key: 'hideDrawings', label: msg`隐藏绘图`, tab: 'drawing', type: 'bool', default: false },
  // 事件（照 TradingView 图表设置里的 Events 页签：分红、拆股、财报各一个开关）：新闻标记画在时间轴上方，过滤同时管标记与事件栏（#2189）。
  {
    key: 'newsMarks',
    label: msg`新闻标记`,
    tab: 'events',
    type: 'bool',
    default: true,
    tip: msg({
      message: '有新闻交易日在时间轴画圆标条数，点开事件栏；回放不显示，只有 A 股、美股和币安有新闻',
      context: 'tooltip',
    }),
  },
  {
    key: 'newsImpact',
    label: msg`影响类型`,
    tab: 'events',
    type: 'multi',
    default: [],
    options: NEWS_IMPACT_NAMES.map((name) => [name, name] as const),
    dropdown: { empty: msg`全部` },
    tip: msg({
      message: '只看选中的影响类型，一个都不选是全部；选了别的市场才有的名字，这个市场就没有对得上的',
      context: 'tooltip',
    }),
  },
  {
    key: 'newsDirection',
    label: msg({ message: '方向', context: '新闻方向' }),
    tab: 'events',
    type: 'multi',
    default: [],
    options: [
      ['positive', msg`利好`],
      ['negative', msg`利空`],
      ['neutral', msg`中性`],
    ],
    dropdown: { empty: msg`全部` },
    tip: msg({
      message: '只看标成利好、利空或中性的新闻，一个都不选是全部；没标过的新闻选了方向就看不到',
      context: 'tooltip',
    }),
  },
  { key: 'hideIndicators', label: msg`隐藏指标`, tab: 'drawing', type: 'bool', default: false },
  { key: 'showFavoritesStrip', label: msg`收藏条`, tab: 'drawing', type: 'bool', default: true },
  {
    key: 'drawingFavorites',
    label: msg`收藏的绘图工具`,
    tab: 'drawing',
    type: 'multi',
    default: [],
    // 正式构建不列还画不了的工具（#722）。
    options: visibleTools(import.meta.env.PROD)
      .flatMap((group) => group.tools)
      .map((tool) => [tool.id, tool.name] as const),
  },
]

/**
 * 工具条上的图型按钮，照 TradingView 顶部的 Bar's style（2026-10-10 在 tradingview.com 读 DOM，记在 #226）：
 * 收藏的图型是只有图标的按钮（悬停提示与 aria-label 写名字，当前这个按下），后面跟一个只有 ▾ 的下拉按钮；
 * 只收藏一个时就这一个按钮，点它开图型下拉；一个都没收藏时是当前图型的图标加 ▾。
 * 收藏与下拉是同一个工具槽：窄了一起进 ⋮（⋮ 里是图型子菜单），不会只剩一半。
 */
const chartTypeButtons = (ctx: PanelContext) => {
  const favorites = ctx.settings.favoriteChartTypes as string[]
  const current = String(ctx.settings.chartType)
  const entries = chartTypeEntries(ctx)
  if (favorites.length === 1)
    return (
      <DropdownTool
        title={labelOf(CHART_TYPES, favorites[0])}
        className={current === favorites[0] ? 'is-on' : undefined}
        label={<ChartTypeIcon id={favorites[0]} />}
        entries={entries}
      />
    )
  const title = t({ message: `图表类型：${labelOf(CHART_TYPES, current)}`, context: 'tooltip' })
  if (favorites.length === 0)
    return (
      <DropdownTool
        title={title}
        label={
          <>
            <ChartTypeIcon id={current} />
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={entries}
      />
    )
  return (
    <>
      <span role="group" aria-label={t`收藏的图表类型`} className="kc-tool-favorites">
        {favorites.map((id) => (
          <ToolButton
            key={id}
            label={labelOf(CHART_TYPES, id)}
            pressed={current === id}
            onClick={() => chooseChartType(ctx, id)}
          >
            <ChartTypeIcon id={id} />
          </ToolButton>
        ))}
      </span>
      <DropdownTool
        title={title}
        className="kc-tool-caret"
        label={
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        }
        entries={entries}
      />
    </>
  )
}

const overlayEntries = (ctx: PanelContext): MenuEntry[] => [
  {
    type: 'item',
    label: t`叠加品种…`,
    onSelect: () => ctx.openDialog({ type: 'instruments', mode: 'compare' }),
  },
  {
    type: 'item',
    label: t`订单簿热力`,
    keys: hotkeyKeys('chart.heatmapLayer'),
    checked: ctx.settings.heatmapLayer === true,
    onSelect: () => toggle(ctx, 'heatmapLayer'),
  },
]

/** 工具条上的市场统计（OpenMarket）：按市场显示，没数据一律「—」。 */

/**
 * 工具条的「提醒」：开建提醒窗，只带品种，价由窗自己按现价填。不拿图上最后一根的收盘去填：
 * 后复权的图上那是乘过因子的价（#460），提醒是按真实成交价判的。
 */
function openNewAlert(ctx: PanelContext) {
  const symbol = ctx.instance.symbol
  if (symbol !== null) ctx.openDialog({ type: 'alert', symbol })
}

const tools: ToolSpec[] = [
  { ...groupTool, cluster: 'symbol' },
  { ...symbolTool, cluster: 'symbol' },
  {
    id: 'quickTimeframes',
    label: msg`收藏的时间框架`,
    side: 'left',
    cluster: 'chart',
    fold: 1,
    render: (ctx) => (
      <Segmented
        size="sm"
        label={t`收藏的时间框架`}
        value={checkedIntervalKey(ctx.settings) ?? ''}
        options={favoriteIntervals(ctx.settings.favoriteTimeframes).map(
          (item) => [intervalKey(item), shortLabel(item)] as const,
        )}
        onValue={(key) => {
          const interval = parseInterval(key)
          if (interval) chooseInterval(ctx, interval)
        }}
      />
    ),
    menu: (ctx) => ({
      type: 'submenu',
      label: t`收藏的时间框架`,
      entries: favoriteIntervals(ctx.settings.favoriteTimeframes).map((item): MenuEntry => ({
        type: 'item',
        label: shortLabel(item),
        checked: intervalKey(item) === checkedIntervalKey(ctx.settings),
        onSelect: () => chooseInterval(ctx, item),
      })),
    }),
  },
  {
    id: 'timeframe',
    label: msg`时间框架`,
    side: 'left',
    cluster: 'chart',
    fold: 1,
    render: (ctx) => <TimeframeTool ctx={ctx} />,
    // 放不下时进 ⋮ 菜单：面板不能嵌在菜单里，打开同一块面板的对话框。
    menu: (ctx) => ({
      type: 'item',
      label: t`时间框架：${timeframeLabel(ctx)}…`,
      onSelect: () => ctx.openPanelDialog('timeframes'),
    }),
  },
  {
    id: 'chartType',
    label: msg`图表类型`,
    side: 'left',
    cluster: 'chart',
    fold: 2,
    render: (ctx) => chartTypeButtons(ctx),
    menu: (ctx) => ({
      type: 'submenu',
      label: t`图表类型：${labelOf(CHART_TYPES, ctx.settings.chartType)}`,
      icon: <ChartTypeIcon id={String(ctx.settings.chartType)} />,
      entries: chartTypeEntries(ctx, { flat: true }),
    }),
  },
  {
    id: 'footprintSettings',
    label: msg`足迹图设置`,
    side: 'left',
    // 只有图型是 Footprint 时才有用，别的图型下不占工具条也不进 ⋮（评审：K 线图的 ⋮ 里不该有它）。
    available: (ctx) => ctx.settings.chartType === 'footprint',
    cluster: 'chart',
    fold: 6,
    render: (ctx) => (
      <ToolButton label={t`足迹图设置`} onClick={() => ctx.toggleSettings('footprint')}>
        <Grid3x3 />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`足迹图设置`, onSelect: () => ctx.toggleSettings('footprint') }),
  },
  // 标题栏不放最新价（2026-12-02 用户定：本身就是看图，价在价格轴和图例上）。
  {
    id: 'marketStats',
    label: msg`市场统计`,
    side: 'left',
    cluster: 'quote',
    fold: 8,
    render: (ctx) => <ChartStats ctx={ctx} />,
  },
  {
    id: 'drawings',
    label: msg`绘制对象`,
    side: 'left',
    cluster: 'analyze',
    fold: 3,
    render: (ctx) => (
      <ToolButton
        label={ctx.settings.railCollapsed === true ? t`展开绘图栏` : t`绘制对象`}
        pressed={drawingRailVisible(ctx)}
        onClick={() => toggleDrawingRail(ctx)}
      >
        <Pencil />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: ctx.settings.railCollapsed === true ? t`展开绘图栏` : t`绘制对象`,
      checked: drawingRailVisible(ctx),
      onSelect: () => toggleDrawingRail(ctx),
    }),
  },
  {
    id: 'indicators',
    label: msg`指标`,
    side: 'left',
    cluster: 'analyze',
    fold: 2,
    render: (ctx) => (
      <Tooltip label={t`指标`} hotkey="chart.indicators">
        <button type="button" className="k-tool kc-tool-text" onClick={() => ctx.openPanelDialog('indicators')}>
          <Trans>指标</Trans>
          {indicatorCount(ctx) > 0 && <span className="kc-tool-count">{indicatorCount(ctx)}</span>}
        </button>
      </Tooltip>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`指标`,
      keys: hotkeyKeys('chart.indicators'),
      onSelect: () => ctx.openPanelDialog('indicators'),
    }),
  },
  {
    id: 'heatmapLayer',
    label: msg`订单簿热力`,
    side: 'left',
    cluster: 'analyze',
    // 双图并排时不挤掉回放（J09）。热力随覆盖层收起，窄屏菜单保留同一个开关。
    fold: 4,
    render: (ctx) => (
      <ToolButton
        label={t`订单簿热力`}
        hotkey="chart.heatmapLayer"
        pressed={ctx.settings.heatmapLayer === true}
        onClick={() => toggle(ctx, 'heatmapLayer')}
      >
        <Flame />
      </ToolButton>
    ),
  },
  {
    id: 'strategies',
    label: msg`策略`,
    side: 'left',
    cluster: 'analyze',
    fold: 2,
    render: (ctx) => (
      <Tooltip label={t`图表脚本回测`}>
        <button
          type="button"
          className="k-tool kc-tool-text"
          onClick={() => ctx.openPanelDialog('indicators', 'strategies')}
        >
          <Trans>策略</Trans>
        </button>
      </Tooltip>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`图表脚本回测…`,
      onSelect: () => ctx.openPanelDialog('indicators', 'strategies'),
    }),
  },
  {
    id: 'indicatorTemplates',
    label: msg`指标模板`,
    side: 'left',
    cluster: 'analyze',
    fold: 6,
    render: (ctx) => (
      <ToolButton label={t`指标模板`} onClick={() => ctx.openPanelDialog('indicatorTemplates')}>
        <LayoutTemplate />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`指标模板…`, onSelect: () => ctx.openPanelDialog('indicatorTemplates') }),
  },
  {
    id: 'overlays',
    label: msg`覆盖层`,
    side: 'left',
    cluster: 'analyze',
    fold: 4,
    render: (ctx) => (
      <DropdownTool
        title={t({ message: '覆盖层', context: 'tooltip' })}
        label={
          <>
            <Layers />
            <span>{t`覆盖层`}</span>
          </>
        }
        entries={overlayEntries(ctx)}
        className="kc-tool-text"
      />
    ),
    menuItems: (ctx) => overlayEntries(ctx),
  },
  // 提醒：照 TradingView 顶栏「指标」后面的 Alert（2026-12-02 在用户的 Chrome 里实看），点开建提醒窗，价由窗按现价填。
  {
    id: 'alert',
    label: msg`提醒`,
    side: 'left',
    cluster: 'analyze',
    fold: 3,
    render: (ctx) => (
      <ToolButton
        label={t`提醒`}
        title={
          ctx.instance.symbol === null
            ? t({ message: `新建提醒（${noData()}）`, context: 'tooltip' })
            : t({ message: '新建提醒', context: 'tooltip' })
        }
        disabled={ctx.instance.symbol === null}
        onClick={() => openNewAlert(ctx)}
      >
        <Bell />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`新建提醒`,
      disabled: ctx.instance.symbol === null,
      hint: ctx.instance.symbol === null ? noData() : undefined,
      onSelect: () => openNewAlert(ctx),
    }),
  },
  {
    id: 'replay',
    label: msg`回放`,
    side: 'left',
    cluster: 'analyze',
    fold: 3,
    render: (ctx) => <ReplayTool ctx={ctx} />,
    menu: (ctx) => {
      const mode = currentMode()
      const on = mode?.owner === ctx.instance.id
      const problem = on
        ? null
        : mode
          ? t`另一张图正在回放`
          : ctx.instance.symbol === null
            ? noData()
            : replayBlocker(ctx.settings)
      return {
        type: 'item',
        label: t`回放`,
        checked: on,
        hint: problem ?? undefined,
        disabled: problem !== null,
        onSelect: () => (on ? exitReplay(ctx) : enterReplay(ctx)),
      }
    },
  },
  // 撤销、重做（#696，照 TradingView 顶栏的两个按钮）：画图、指标、设置的改动；没有可撤的灰着。
  {
    id: 'undoRedo',
    label: msg`撤销 / 重做`,
    side: 'left',
    cluster: 'history',
    fold: 4,
    render: (ctx) => (
      <>
        <ToolButton
          label={t`撤销`}
          hotkey="chart.undo"
          disabled={!ctx.history.undo}
          onClick={() => ctx.dispatch({ type: 'undo' })}
        >
          <Undo2 />
        </ToolButton>
        <ToolButton
          label={t`重做`}
          hotkey="chart.redo"
          disabled={!ctx.history.redo}
          onClick={() => ctx.dispatch({ type: 'redo' })}
        >
          <Redo2 />
        </ToolButton>
      </>
    ),
    menuItems: (ctx) => [
      {
        type: 'item',
        label: t`撤销`,
        keys: hotkeyKeys('chart.undo'),
        disabled: !ctx.history.undo,
        onSelect: () => ctx.dispatch({ type: 'undo' }),
      },
      {
        type: 'item',
        label: t`重做`,
        keys: hotkeyKeys('chart.redo'),
        disabled: !ctx.history.redo,
        onSelect: () => ctx.dispatch({ type: 'redo' }),
      },
    ],
  },
  {
    id: 'mouse',
    label: msg`鼠标`,
    side: 'left',
    cluster: 'view',
    fold: 4,
    render: (ctx) => (
      <DropdownTool
        title={t({ message: '鼠标', context: 'tooltip' })}
        label={<MousePointer2 />}
        entries={cursorEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: t`鼠标`, entries: cursorEntries(ctx) }),
  },
  {
    id: 'hide',
    label: msg`隐藏`,
    side: 'left',
    cluster: 'view',
    fold: 5,
    render: (ctx) => (
      <DropdownTool
        title={t({ message: '隐藏绘图 / 指标', context: 'tooltip' })}
        label={<Eye />}
        entries={hideEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: t`隐藏`, entries: hideEntries(ctx) }),
  },
  {
    id: 'objects',
    label: msg`对象树`,
    side: 'left',
    cluster: 'view',
    fold: 5,
    render: (ctx) => (
      <ToolButton label={t`对象树`} hotkey="chart.objects" onClick={() => ctx.openPanelDialog('objects')}>
        <ListTree />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`对象树`,
      keys: hotkeyKeys('chart.objects'),
      onSelect: () => ctx.openPanelDialog('objects'),
    }),
  },
  {
    id: 'dataWindow',
    label: msg`数据窗口`,
    side: 'left',
    cluster: 'view',
    fold: 5,
    render: (ctx) => (
      <ToolButton
        label={t`数据窗口`}
        title={t({ message: '数据窗口：十字线那一根的读数，停靠在图的右侧', context: 'tooltip' })}
        pressed={ctx.settings.showDataWindow === true}
        onClick={() => toggle(ctx, 'showDataWindow')}
      >
        <TableProperties />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`数据窗口`,
      checked: ctx.settings.showDataWindow === true,
      onSelect: () => toggle(ctx, 'showDataWindow'),
    }),
  },
  {
    id: 'templates',
    label: msg`图表模板`,
    side: 'left',
    cluster: 'view',
    fold: 6,
    render: (ctx) => (
      <DropdownTool
        label={
          <>
            <LayoutGrid />
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        title={t({ message: `图表模板：${ctx.instance.config.template ?? t`未命名`}`, context: 'tooltip' })}
        entries={templateEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: t`图表模板`, entries: templateEntries(ctx) }),
  },
  {
    id: 'tradingPanel',
    label: msg`交易面板`,
    side: 'left',
    cluster: 'trade',
    fold: 6,
    render: (ctx) => (
      <ToolButton
        label={t`交易面板`}
        pressed={ctx.settings.showTradingPanel === true}
        onClick={() => toggle(ctx, 'showTradingPanel')}
      >
        <PanelRight />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`交易面板`,
      checked: ctx.settings.showTradingPanel === true,
      onSelect: () => toggle(ctx, 'showTradingPanel'),
    }),
  },
  {
    id: 'scale',
    label: msg`比例`,
    side: 'right',
    cluster: 'axis',
    fold: 5,
    render: (ctx) => (
      <DropdownTool
        title={t({ message: '比例', context: 'tooltip' })}
        label={<Scaling />}
        entries={scaleEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: t`比例`, entries: scaleEntries(ctx) }),
  },
  {
    id: 'linkPriceAxis',
    label: msg`链接价格轴`,
    side: 'right',
    cluster: 'axis',
    fold: 6,
    render: (ctx) => <PriceLink ctx={ctx} />,
    menu: (ctx) => ({
      type: 'item',
      label: t`链接价格轴`,
      checked: ctx.settings.linkPriceAxis === true,
      onSelect: () => toggle(ctx, 'linkPriceAxis'),
    }),
  },
  {
    id: 'screenshot',
    label: msg`截图`,
    side: 'right',
    cluster: 'capture',
    fold: 5,
    render: (ctx) =>
      ctx.instance.symbol === null ? (
        <ToolButton
          label={t`截图`}
          title={t({ message: `截图（${noData()}）`, context: 'tooltip' })}
          disabled
          onClick={() => {}}
        >
          <Camera />
        </ToolButton>
      ) : (
        <DropdownTool
          title={t({ message: '截图', context: 'tooltip' })}
          label={<Camera />}
          entries={screenshotEntries(ctx)}
        />
      ),
    menu: (ctx) =>
      ctx.instance.symbol === null
        ? { type: 'item', label: t`截图`, hint: noData(), disabled: true, onSelect: () => {} }
        : { type: 'submenu', label: t`截图`, entries: screenshotEntries(ctx) },
  },
  // 全屏：照 TradingView 顶栏最右的全屏钮（2026-12-02 用户定「就照 TradingView 那个做」）：这一格占满整个屏幕，Esc 或再点一次退出。
  // 格子越小越想放大看，所以它比同组的截图晚收。
  {
    id: 'fullscreen',
    label: msg`全屏`,
    side: 'right',
    cluster: 'capture',
    fold: 2,
    render: (ctx) => (
      <ToolButton
        label={ctx.pane.fullscreen ? t`退出全屏` : t`全屏`}
        pressed={ctx.pane.fullscreen}
        onClick={ctx.pane.toggleFullscreen}
      >
        {ctx.pane.fullscreen ? <Minimize /> : <Maximize />}
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: ctx.pane.fullscreen ? t`退出全屏` : t`全屏`,
      onSelect: ctx.pane.toggleFullscreen,
    }),
  },
  {
    id: 'goToDate',
    label: msg`转到日期`,
    side: 'right',
    cluster: 'capture',
    fold: 4,
    render: (ctx) => (
      <ToolButton
        label={t`转到日期`}
        title={ctx.instance.symbol ? undefined : t({ message: `转到日期（${noData()}）`, context: 'tooltip' })}
        hotkey="chart.goToDate"
        disabled={ctx.instance.symbol === null}
        onClick={() => ctx.openPanelDialog('goToDate')}
      >
        <CalendarDays />
      </ToolButton>
    ),
    menu: (ctx) => goToDateEntry(ctx),
  },
  {
    id: 'settings',
    label: msg`设置`,
    side: 'right',
    cluster: 'settings',
    fold: 2,
    render: (ctx) => (
      <ToolButton label={t`设置`} hotkey="chart.settings" onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`设置…`,
      keys: hotkeyKeys('chart.settings'),
      onSelect: () => ctx.toggleSettings(),
    }),
  },
]

export const chartSpec: PanelSpec = {
  kind: 'chart',
  // 照 OpenMarket 高级设置的小节；周期（柱类型 / 时间框架 / 收藏周期）在工具条和周期菜单里改，不进设置；Footprint、TPO、Order Flow 各单独一页。
  tabs: [
    ['pane', msg({ message: '面板', context: '窗格页' })],
    ['source', msg`来源`],
    ['style', msg`样式`],
    ['statusLine', msg`状态栏`],
    ['canvas', msg`画布`],
    ['priceAxis', msg`价格轴`],
    ['timeAxis', msg`时间轴`],
    ['footprint', FOOTPRINT_NAME],
    // 页签栏窄，写短名；全名留给图表类型菜单。
    ['tpo', 'TPO'],
    ['orderFlow', 'Order Flow'],
    ['trading', msg({ message: '交易', context: '设置页签' })],
    ['drawing', msg`绘图`],
    ['events', msg`事件`],
  ],
  fields,
  settingsTitle: msg`主图`,
  // 设置栏标题只写品种与周期（不露出 .SIM 这种内部 id）；没选品种写「图表设置」。
  settingsHeading: (ctx) =>
    ctx.instance.symbol ? `${symbolCode(ctx.instance.symbol)} · ${timeframeLabel(ctx)}` : t`图表设置`,
  objectTabs: ['footprint', 'tpo', 'orderFlow'],
  layerName: (layer) =>
    isCompare(layer)
      ? t`比较 ${parseSymbolRef(String(layer.params?.symbol ?? '')).code}`
      : (indicatorDef(layer.ref)?.name ?? layerDef(layer)?.title ?? layer.ref),
  layerColor,
  indicatorLayers: (ref) => ref !== COMPARE_REF,
  strategyLayer: (layer) => strategyLayers([layer]).length > 0 || pineStrategyLayers([layer]).length > 0,
  drawingTools: (id) => ALL_DRAWING_TOOLS.some((tool) => tool.id === id),
  layerInputs: (layer) => (layer.ref === COMPARE_REF ? COMPARE_INPUTS : layerInputs(layer)),
  fieldBlocked: (key, ctx) => (key === 'adjust' ? adjustBlocked(ctx.settings, ctx.instance.config.layers) : null),
  // 颜色按这是第几个比较品种从系列色里取，取 CSS 里的值存下（设置里看到的就是图上的）。
  compare: (symbol, scale, config) => {
    const color = getComputedStyle(document.documentElement)
      .getPropertyValue(compareColorToken(config.layers.filter(isCompare).length))
      .trim()
    return compareActions(symbol, scale, color)
  },
  tools,
  showsOwnTitle: true,
  Body: ChartBody,
  dialogs: {
    protect: lazyDialog(() => import('../ledger-tables/ProtectDialog'), 'ProtectDialog'),
    indicators: IndicatorDialog,
    indicatorTemplates: IndicatorTemplatesDialog,
    objects: ObjectTreeDialog,
    drawingSettings: DrawingSettingsDialog,
    goToDate: GoToDateDialog,
    symbolInfo: SymbolInfoDialog,
    replayDate: ReplayDateDialog,
    replayTemplates: ReplayTemplatesDialog,
    symbolNote: SymbolNoteDialog,
    timeframes: TimeframeDialog,
    customInterval: CustomIntervalDialog,
    close: CloseDialog,
    orderConfirm: OrderConfirmDialog,
    trace: OrderTraceDialog,
  },
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
  // 图表：这个品种的数据源断了、这个品种的告警触发了（#2291）。
  attention: sameSymbol('feed', 'alert'),
}

function PriceLink({ ctx }: { ctx: PanelContext }) {
  const members = useContext(LinkMembersContext)
  const { group, id, symbol } = ctx.instance
  const peers = members.filter(
    (m) => m.widget.id !== id && m.widget.group === group && ['chart', 'orderBook', 'dom'].includes(m.widget.kind),
  )
  const same = peers.filter((m) => symbol && m.widget.symbol === symbol)
  const linked = same
    .filter((m) => m.widget.config.settings.linkPriceAxis === true)
    .map((m) => m.label)
    .join(' / ')
  const title =
    !group || !peers.length
      ? t`请在联动中加入另一张图表或盘口所在组`
      : !same.length
        ? t`请先切到相同品种`
        : !linked
          ? t`请在同组的另一面板开启链接价格轴`
          : ctx.settings.linkPriceAxis === true
            ? t`同步价格范围 · ${linked}`
            : t`开启后同步价格范围 · ${linked}`
  return (
    <ToolButton
      label={t`链接价格轴`}
      title={title}
      pressed={ctx.settings.linkPriceAxis === true}
      onClick={() => toggle(ctx, 'linkPriceAxis')}
    >
      <Link2 />
    </ToolButton>
  )
}
