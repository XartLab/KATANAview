// SPDX-License-Identifier: AGPL-3.0-only
import { canTradeHeatmap } from './heatmap-view'
import { exitField } from '../ledger-tables/panel-exits'
import type { PanelContext as TradeContext } from '../kit/types'
import { msg, t } from '@lingui/core/macro'
import { LayoutGrid, Settings } from 'lucide-react'
import { groupTool, segmentTool, symbolTool } from '../kit/toolbar/common-tools'
import { HeatmapGroupingTool } from './HeatmapGroupingTool'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { LiveTool, goLive } from './LiveTool'
import { DEFAULT_PALETTE, PALETTES, PALETTE_OPTIONS, paletteGradient } from './palettes'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const HeatmapBody = lazyBody(() => import('./HeatmapBody'), 'HeatmapBody')

// 热力图：目录里的 ATAS Heatmap，2D 模式（#32）与 3D 模式（#33，规格 #58）；工具条上的分段切换。
// 设置项与默认值照 ATAS Web（2026-10-07 实测：新开部件读站点存档 atasweb.workspace，见 #32 的对照记录），
// 按它的分组分三页：热力、气泡、叠加。存档里另有 breakpointPercent / upperCutOff / lowerCutOff / invertPalette / splitMode，
// 界面上没有、含义没公开，不做。价位合并跟市场深度同一套档位（ATAS Web 的 Scale by lower level 含义没公开，没做）。
// 数据源（#2819）：挂单（上面这些）或成交量场（由 K 线估算的价位 × 时间 × 成交量），共用色板、截断、价位合并、2D / 3D；
// 成交量场用不上的（气泡、买一卖一、盘口条、按 Delta 着色、CVD）在成交量场下灰掉。
// 跟 ATAS Web 不一样的默认值（2026-10-08，用户嫌太刺、气泡太大太密，照 ATAS X 桌面版的感觉调）：色板、气泡大小 25 → 20。

const MODES = [
  ['2d', '2D'],
  ['3d', '3D'],
] as const

/** 成交量场的 K 线周期预设（周期写法同图表与脚本扫描）。 */
const BAR_INTERVALS = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D'] as const

const field = (settings: Readonly<Record<string, unknown>>) => settings.source === 'volumeField'
const book = (settings: Readonly<Record<string, unknown>>) => !field(settings)

const SWATCHES = Object.fromEntries(PALETTES.map((palette) => [palette.id, paletteGradient(palette)]))

const unavailable = (s: TradeContext['settings']) => !canTradeHeatmap(s)
const toggle = (ctx: TradeContext) =>
  ctx.dispatch({ type: 'set', key: 'heatmapTrading', value: ctx.settings.heatmapTrading !== true })
const fields: FieldSpec[] = [
  exitField('heat'),
  { key: 'heatmapTrading', label: msg`点击下单`, tab: 'heat', type: 'bool', default: false, disabledWhen: unavailable },
  {
    key: 'source',
    label: msg`数据源`,
    tab: 'heat',
    type: 'enum',
    default: 'book',
    options: [
      ['book', msg({ message: '挂单', context: '数据源' })],
      ['orders', msg`逐笔委托`],
      ['volumeField', msg`成交量场`],
    ],
    tip: msg({
      message:
        '挂单：盘口各价位挂单量随时间的热度。成交量场：由 K 线估算的各价位成交量，每根 K 线一列，不是逐笔、不分主动买卖。逐笔委托：由每笔加单、撤单、成交重建（A 股 L2）',
      context: 'tooltip',
    }),
  },
  {
    key: 'barInterval',
    label: msg`K 线周期`,
    tab: 'heat',
    type: 'enum',
    // 默认 5 分钟：视图默认看 120 根 = 10 小时，一个交易时段的结构在一屏里。
    default: 'M5',
    options: BAR_INTERVALS.map((value) => [value, value] as const),
    disabledWhen: book,
    tip: msg({ message: '成交量场每一列是这个周期的一根 K 线', context: 'tooltip' }),
  },
  {
    key: 'wickWeight',
    label: msg`影线权重`,
    tab: 'heat',
    type: 'number',
    // 0.5：假设成交更多发生在开收之间（实体密度 1），是假设不是测量，所以做成设置（katana-volume-field 的说明）。
    default: 0.5,
    min: 0,
    max: 1,
    step: 0.05,
    disabledWhen: book,
    tip: msg({
      message: '一根 K 线的量按实体密度 1、影线密度这个数摊到价位上；0 是只摊在实体上，1 是整根均匀',
      context: 'tooltip',
    }),
  },
  {
    key: 'profileBars',
    label: msg`剖面根数`,
    tab: 'heat',
    type: 'number',
    // 120：跟视图默认看的根数一样，默认的剖面就是一屏的量。
    default: 120,
    min: 5,
    max: 1000,
    step: 1,
    disabledWhen: book,
    tip: msg({ message: 'POC 与价值区按最近这么多根 K 线的量算，每一根都往前滚', context: 'tooltip' }),
  },
  {
    key: 'valueArea',
    label: msg`价值区比例`,
    tab: 'heat',
    type: 'number',
    // 70%：市场剖面（Market Profile）的通行取法。
    default: 70,
    min: 10,
    max: 100,
    step: 1,
    unit: '%',
    disabledWhen: book,
    tip: msg({ message: '价值区从 POC 起往上下扩，直到占剖面总量的这个比例', context: 'tooltip' }),
  },
  {
    key: 'mode',
    label: msg`视图（View）`,
    tab: 'heat',
    type: 'enum',
    default: '2d',
    options: MODES,
    tip: msg({ message: '2D 看时间 × 价格；3D 把挂单量立成地形，大挂单成墙', context: 'tooltip' }),
  },
  { key: 'heatmap', label: msg`显示热力（Heatmap）`, tab: 'heat', type: 'bool', default: true },
  {
    key: 'legend',
    label: msg`显示图例`,
    tab: 'heat',
    type: 'bool',
    default: true,
    tip: msg({
      message: '画布左下角的图例：说明背景色、右侧深度条、成交气泡各是什么，色条与数值跟着设置走；点图例标题可以收起',
      context: 'tooltip',
    }),
  },
  {
    key: 'palette',
    label: msg`色板（Heat Map color）`,
    tab: 'heat',
    type: 'enum',
    default: DEFAULT_PALETTE,
    options: PALETTE_OPTIONS,
    swatches: SWATCHES,
    tip: msg({ message: '默认是柔和的冷到热；ATAS 原样的那套也在里面', context: 'tooltip' }),
  },
  {
    key: 'upperCutoff',
    label: msg`上截断 %（Cut-off Upper）`,
    tab: 'heat',
    type: 'number',
    default: 98,
    min: 50,
    max: 100,
    step: 1,
    unit: '%',
    tip: msg({ message: '可见格子里挂单量在这个百分位以上的都取最热的颜色', context: 'tooltip' }),
  },
  {
    key: 'lowerCutoff',
    label: msg`下截断 %（Cut-off Lower）`,
    tab: 'heat',
    type: 'number',
    default: 20,
    min: 0,
    max: 95,
    step: 1,
    unit: '%',
    tip: msg({ message: '可见格子里挂单量在这个百分位以下的不画，小单因此不显示', context: 'tooltip' }),
  },
  {
    key: 'grouping',
    label: msg`价位合并`,
    tab: 'heat',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message:
        '最小变动价位的倍数；自动（最小值）= 挂单按价格选一档，成交量场按 K 线的振幅选一档，工具条上显示选出的那一档。工具条上按档位选更方便',
      context: 'tooltip',
    }),
  },
  {
    key: 'bubbles',
    label: msg`显示气泡（Bubbles）`,
    tab: 'bubbles',
    type: 'bool',
    default: true,
    disabledWhen: field,
  },
  {
    key: 'bubbleSize',
    label: msg`大小（Size）`,
    tab: 'bubbles',
    type: 'number',
    default: 20,
    disabledWhen: field,
    min: 5,
    max: 60,
    step: 1,
    unit: 'px',
    tip: msg({ message: '最大的气泡的半径；半径不到 3 像素的不画', context: 'tooltip' }),
  },
  {
    key: 'clustering',
    label: msg`聚合（Clustering）`,
    tab: 'bubbles',
    type: 'number',
    default: 3,
    disabledWhen: field,
    min: 0.5,
    max: 10,
    step: 0.1,
    tip: msg({ message: '多久的成交合成一个气泡：每 1.0 是画面上 10 像素宽的时间，缩放时跟着变', context: 'tooltip' }),
  },
  {
    key: 'bubbleCalc',
    label: msg`大小按（Calc）`,
    tab: 'bubbles',
    disabledWhen: field,
    type: 'enum',
    default: 'delta',
    options: [
      ['volume', msg`成交量（Volume）`],
      ['delta', msg`买卖差（Delta）`],
    ],
  },
  {
    key: 'bubbleFill',
    label: msg`填色（Fill）`,
    tab: 'bubbles',
    disabledWhen: field,
    type: 'enum',
    default: 'pie',
    options: [
      ['pie', msg`按买卖占比分扇形（Pie）`],
      ['dominant', msg`只用多的一边（Dominant）`],
    ],
  },
  {
    key: 'bestPrices',
    label: msg`买一卖一（Best Bid/Ask）`,
    tab: 'overlays',
    type: 'bool',
    default: true,
    disabledWhen: field,
    tip: msg({
      message: '买一（绿）、卖一（红）两条阶梯线，价格轴上的标签前写着「买一」「卖一」',
      context: 'tooltip',
    }),
  },
  {
    key: 'depth',
    label: msg`市场深度条（Depth of Market）`,
    tab: 'overlays',
    type: 'bool',
    default: true,
    disabledWhen: field,
  },
  { key: 'volume', label: msg`成交量（Volume）`, tab: 'overlays', type: 'bool', default: true },
  {
    key: 'volumeMode',
    label: msg`成交量显示（Volume mode）`,
    tab: 'overlays',
    disabledWhen: field,
    type: 'enum',
    default: 'split',
    options: [
      ['total', msg`总量（Total）`],
      ['split', msg`买卖分开（Asks / Bids）`],
      ['buys', msg`只看主动买（Asks）`],
      ['sells', msg`只看主动卖（Bids）`],
      ['ticks', msg`笔数（Ticks）`],
    ],
  },
  {
    key: 'volumeByDelta',
    label: msg`成交量按 Delta 着色`,
    tab: 'overlays',
    type: 'bool',
    default: false,
    disabledWhen: field,
    tip: msg({ message: '总量与笔数那一根柱：买多于卖用买色，卖多于买用卖色；其余模式不受影响', context: 'tooltip' }),
  },
  {
    key: 'lastPrice',
    label: msg`最新成交价线（Current price）`,
    tab: 'overlays',
    type: 'bool',
    default: true,
    tip: msg({ message: '横贯热力区的虚线，价格轴上有同价的标签，标签前写着「最新」', context: 'tooltip' }),
  },
  {
    key: 'cvd',
    label: 'CVD',
    tab: 'overlays',
    type: 'bool',
    default: false,
    disabledWhen: field,
    tip: msg({
      message: '累计 Delta：主动买减主动卖的累计量，从这个面板拿到的第一笔成交起算；叠在成交量条上面',
      context: 'tooltip',
    }),
  },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'grouping',
    label: msg`价位合并`,
    side: 'left',
    render: (ctx) => <HeatmapGroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: t`价位合并…`, onSelect: () => ctx.openSettings('heat') }),
  },
  segmentTool('mode', msg`视图`, MODES),
  {
    id: 'heatmapTrading',
    label: msg`点击下单`,
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label={t`点击下单`}
        disabled={unavailable(ctx.settings)}
        pressed={!unavailable(ctx.settings) && ctx.settings.heatmapTrading === true}
        onClick={() => toggle(ctx)}
      >{t`点击下单`}</ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`点击下单`,
      disabled: unavailable(ctx.settings),
      onSelect: () => toggle(ctx),
    }),
  },
  {
    id: 'live',
    label: msg`回到实时`,
    side: 'left',
    render: (ctx) => <LiveTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: t`回到实时`, onSelect: () => goLive(ctx) }),
  },
  {
    id: 'templates',
    label: msg`模板`,
    side: 'right',
    render: (ctx) => {
      const name = ctx.instance.config.template ?? t`未命名`
      return (
        <DropdownTool
          label={
            <>
              <LayoutGrid />
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          title={t({ message: `模板：${name}`, context: 'tooltip' })}
          entries={templateEntries(ctx)}
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`模板`, entries: templateEntries(ctx) }),
  },
  {
    id: 'settings',
    label: msg`设置`,
    side: 'right',
    render: (ctx) => (
      <ToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const heatmapSpec: PanelSpec = {
  kind: 'heatmap',
  dialogs: { close: lazyDialog(() => import('../ledger-tables/CloseDialog'), 'CloseDialog') },
  tabs: [
    ['heat', msg({ message: '热力', context: '设置页签' })],
    ['bubbles', msg`气泡`],
    ['overlays', msg({ message: '叠加', context: '设置页签' })],
  ],
  fields,
  tools,
  Body: HeatmapBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
