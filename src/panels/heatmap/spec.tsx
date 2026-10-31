// SPDX-License-Identifier: AGPL-3.0-only
import { LayoutGrid, Settings } from 'lucide-react'
import { groupTool, segmentTool, symbolTool } from '../kit/common-tools'
import { GroupingTool } from '../kit/GroupingTool'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { templateEntries } from '../kit/TemplatesDialog'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { HeatmapBody } from './HeatmapBody'
import { LiveTool, goLive } from './LiveTool'
import { DEFAULT_PALETTE, PALETTES, PALETTE_OPTIONS, paletteGradient } from './palettes'

// 热力图：目录里的 ATAS Heatmap，2D 模式（#32）与 3D 模式（#33，规格 #58）；工具条上的分段切换。
// 设置项与默认值照 ATAS Web（2026-10-07 实测：新开部件读站点存档 atasweb.workspace，见 #32 的对照记录），
// 按它的分组分三页：热力、气泡、叠加。存档里另有 breakpointPercent / upperCutOff / lowerCutOff / invertPalette / splitMode，
// 界面上没有、含义没公开，不做。价位合并跟市场深度同一套档位（ATAS Web 的 Scale by lower level 含义没公开，没做）。
// 跟 ATAS Web 不一样的默认值（2026-10-08，用户嫌太刺、气泡太大太密，照 ATAS X 桌面版的感觉调）：色板、气泡大小 25 → 20。

const MODES = [
  ['2d', '2D'],
  ['3d', '3D'],
] as const

const SWATCHES = Object.fromEntries(PALETTES.map((palette) => [palette.id, paletteGradient(palette)]))

const fields: FieldSpec[] = [
  {
    key: 'mode',
    label: '视图（View）',
    tab: 'heat',
    type: 'enum',
    default: '2d',
    options: MODES,
    tip: '2D 看时间 × 价格；3D 把挂单量立成地形，大挂单成墙',
  },
  { key: 'heatmap', label: '显示热力（Heatmap）', tab: 'heat', type: 'bool', default: true },
  {
    key: 'palette',
    label: '色板（Heat Map color）',
    tab: 'heat',
    type: 'enum',
    default: DEFAULT_PALETTE,
    options: PALETTE_OPTIONS,
    swatches: SWATCHES,
    tip: '默认是柔和的冷到热；ATAS 原样的那套也在里面',
  },
  {
    key: 'upperCutoff',
    label: '上截断 %（Cut-off Upper）',
    tab: 'heat',
    type: 'number',
    default: 98,
    min: 50,
    max: 100,
    step: 1,
    unit: '%',
    tip: '可见格子里挂单量在这个百分位以上的都取最热的颜色',
  },
  {
    key: 'lowerCutoff',
    label: '下截断 %（Cut-off Lower）',
    tab: 'heat',
    type: 'number',
    default: 20,
    min: 0,
    max: 95,
    step: 1,
    unit: '%',
    tip: '可见格子里挂单量在这个百分位以下的不画，小单因此不显示',
  },
  {
    key: 'grouping',
    label: '价位合并',
    tab: 'heat',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    max: 1_000_000_000,
    tip: '最小变动价位的倍数；自动（最小值）= 按价格选一档，工具条上显示选出的那一档。工具条上按档位选更方便',
  },
  { key: 'bubbles', label: '显示气泡（Bubbles）', tab: 'bubbles', type: 'bool', default: true },
  {
    key: 'bubbleSize',
    label: '大小（Size）',
    tab: 'bubbles',
    type: 'number',
    default: 20,
    min: 5,
    max: 60,
    step: 1,
    unit: 'px',
    tip: '最大的气泡的半径；半径不到 3 像素的不画',
  },
  {
    key: 'clustering',
    label: '聚合（Clustering）',
    tab: 'bubbles',
    type: 'number',
    default: 3,
    min: 0.5,
    max: 10,
    step: 0.1,
    tip: '多久的成交合成一个气泡：每 1.0 是画面上 10 像素宽的时间，缩放时跟着变',
  },
  {
    key: 'bubbleCalc',
    label: '大小按（Calc）',
    tab: 'bubbles',
    type: 'enum',
    default: 'delta',
    options: [
      ['volume', '成交量（Volume）'],
      ['delta', '买卖差（Delta）'],
    ],
  },
  {
    key: 'bubbleFill',
    label: '填色（Fill）',
    tab: 'bubbles',
    type: 'enum',
    default: 'pie',
    options: [
      ['pie', '按买卖占比分扇形（Pie）'],
      ['dominant', '只用多的一边（Dominant）'],
    ],
  },
  { key: 'bestPrices', label: '买一卖一（Best Bid/Ask）', tab: 'overlays', type: 'bool', default: true },
  { key: 'depth', label: '市场深度条（Depth of Market）', tab: 'overlays', type: 'bool', default: true },
  { key: 'volume', label: '成交量（Volume）', tab: 'overlays', type: 'bool', default: true },
  {
    key: 'volumeMode',
    label: '成交量显示（Volume mode）',
    tab: 'overlays',
    type: 'enum',
    default: 'split',
    options: [
      ['total', '总量（Total）'],
      ['split', '买卖分开（Asks / Bids）'],
      ['buys', '只看主动买（Asks）'],
      ['sells', '只看主动卖（Bids）'],
      ['ticks', '笔数（Ticks）'],
    ],
  },
  {
    key: 'volumeByDelta',
    label: '成交量按 Delta 着色',
    tab: 'overlays',
    type: 'bool',
    default: false,
    tip: '总量与笔数那一根柱：买多于卖用买色，卖多于买用卖色；其余模式不受影响',
  },
  {
    key: 'lastPrice',
    label: '最新成交价线（Current price）',
    tab: 'overlays',
    type: 'bool',
    default: true,
    tip: '横贯热力区的虚线，价格轴上有同价的标签',
  },
  {
    key: 'cvd',
    label: 'CVD',
    tab: 'overlays',
    type: 'bool',
    default: false,
    tip: '累计 Delta：主动买减主动卖的累计量，从这个面板拿到的第一笔成交起算；叠在成交量条上面',
  },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'grouping',
    label: '价位合并',
    side: 'left',
    render: (ctx) => <GroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: '价位合并…', onSelect: () => ctx.openSettings('heat') }),
  },
  segmentTool('mode', '视图', MODES),
  {
    id: 'live',
    label: '回到实时',
    side: 'left',
    render: (ctx) => <LiveTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: '回到实时', onSelect: () => goLive(ctx) }),
  },
  {
    id: 'templates',
    label: '模板',
    side: 'right',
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
        title={`模板：${ctx.instance.config.template ?? '未命名'}`}
        entries={templateEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: '模板', entries: templateEntries(ctx) }),
  },
  {
    id: 'settings',
    label: '设置',
    side: 'right',
    render: (ctx) => (
      <ToolButton label="设置" onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '设置', onSelect: () => ctx.toggleSettings() }),
  },
]

export const heatmapSpec: PanelSpec = {
  kind: 'heatmap',
  tabs: [
    ['heat', '热力'],
    ['bubbles', '气泡'],
    ['overlays', '叠加'],
  ],
  fields,
  tools,
  Body: HeatmapBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
