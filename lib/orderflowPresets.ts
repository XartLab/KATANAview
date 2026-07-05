// orderflowPresets —— 订单流场景预设（issue #10 P0.5 §3）
// 归并原则：不另立一套存取体系——WorkspacePreset 就是 WorkspaceTemplate 的语义别名，
// 与 lib/workspace-templates.ts 的 WORKSPACE_TEMPLATES 拼接进同一个数组消费；
// Dom/Footprint/Heatmap/Tape 预设是"面板 config 的具名快照"，写入 PanelInstance.config，
// 复用现有工作区持久化机制（terminal.tsx 的 LS_WORKSPACES localStorage），不新造存储层。

import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance } from '@/components/terminal/panel-registry'
import type { MarketUniverse } from './market-data'
import type { WorkspaceTemplate } from './workspace-templates'
import { defaultDomColumnConfig, type DomColumnConfig } from './dom-columns'
import { defaultFootprintSettings, type FootprintSettings } from './footprint-modes'
import { INTERACTION_TOKENS } from './interactionTokens'

/** WorkspacePreset 是 WorkspaceTemplate 的语义别名——同一个形状，同一个消费入口 */
export type WorkspacePreset = WorkspaceTemplate

export type DomPreset = {
  id: string
  name: string
  columns: DomColumnConfig
}

export type FootprintPreset = {
  id: string
  name: string
  settings: FootprintSettings
}

export type HeatmapPreset = {
  id: string
  name: string
  /** 热力强度（0-1），映射到渲染层 alpha 插值区间 [colorIntensity.heatmapAlphaMin, heatmapAlphaMax] */
  intensity: number
}

export type TapePreset = {
  id: string
  name: string
  /** 大宗成交高亮阈值（手数），对应 tape.tsx BLOCK_SIZE */
  blockSize: number
  /** 是否启用"累计打印"聚合（对齐 smart-tape.md showCumulativeTicks，P0 UI 未接线，字段先声明） */
  showCumulativeTicks: boolean
}

const DEFAULT_TICK = 0.01

/* ---------- 子预设：Dom / Footprint / Heatmap / Tape ---------- */

export const DOM_PRESETS: DomPreset[] = [
  { id: 'dom-default', name: '标准盘口', columns: defaultDomColumnConfig() },
]

export const FOOTPRINT_PRESETS: FootprintPreset[] = [
  { id: 'footprint-bidask', name: 'Bid×Ask（默认）', settings: defaultFootprintSettings(DEFAULT_TICK) },
  {
    id: 'footprint-delta',
    name: 'Delta 聚焦',
    settings: { ...defaultFootprintSettings(DEFAULT_TICK), mode: 'delta' },
  },
]

export const HEATMAP_PRESETS: HeatmapPreset[] = [
  { id: 'heatmap-standard', name: '标准强度', intensity: 0.6 },
  { id: 'heatmap-high-contrast', name: '高对比', intensity: INTERACTION_TOKENS.colorIntensity.heatmapAlphaMax },
]

export const TAPE_PRESETS: TapePreset[] = [
  { id: 'tape-standard', name: '标准', blockSize: 100, showCumulativeTicks: false },
  { id: 'tape-block-hunter', name: '大宗猎手', blockSize: 50, showCumulativeTicks: true },
]

/* ---------- 面板实例构造小工具（与 workspace-templates.ts panel() 同约定：容器 id = ct-<面板id>） ---------- */

function panel(id: string, type: PanelInstance['type'], config: Record<string, unknown> = {}): PanelInstance {
  return { id, type, containerId: `ct-${id}`, group: 'A', config }
}

/* ---------- 1. ATAS 刮头皮默认（scalping） ---------- */

const scalpingPanels: PanelInstance[] = [
  panel('orderbook-1', 'orderbook'),
  panel('tape-1', 'tape', { blockSize: TAPE_PRESETS[0].blockSize }),
  panel('orderflowchart-1', 'orderflowchart'),
]

const scalpingLayout: Layout = [
  { i: 'ct-orderbook-1', x: 0, y: 0, w: 3, h: 18 },
  { i: 'ct-tape-1', x: 3, y: 0, w: 2, h: 18 },
  { i: 'ct-orderflowchart-1', x: 5, y: 0, w: 7, h: 18 },
]

/* ---------- 2. 足迹图聚焦（footprint focus） ---------- */

const footprintFocusPanels: PanelInstance[] = [
  panel('footprint-1', 'footprint', { mode: FOOTPRINT_PRESETS[0].settings.mode }),
  panel('flowsummary-1', 'flowsummary'),
]

const footprintFocusLayout: Layout = [
  { i: 'ct-footprint-1', x: 0, y: 0, w: 9, h: 22 },
  { i: 'ct-flowsummary-1', x: 9, y: 0, w: 3, h: 22 },
]

/* ---------- 3. DOM 聚焦（dom focus） ---------- */

const domFocusPanels: PanelInstance[] = [
  panel('orderbook-1', 'orderbook'),
  panel('liquidity-1', 'liquidity'),
]

const domFocusLayout: Layout = [
  { i: 'ct-orderbook-1', x: 0, y: 0, w: 4, h: 20 },
  { i: 'ct-liquidity-1', x: 4, y: 0, w: 8, h: 20 },
]

/* ---------- 4. 回放复盘（replay review） ---------- */

const replayReviewPanels: PanelInstance[] = [
  panel('orderflowchart-1', 'orderflowchart'),
  panel('footprint-1', 'footprint'),
  panel('evidence-1', 'evidence'),
]

const replayReviewLayout: Layout = [
  { i: 'ct-orderflowchart-1', x: 0, y: 0, w: 8, h: 16 },
  { i: 'ct-footprint-1', x: 8, y: 0, w: 4, h: 16 },
  { i: 'ct-evidence-1', x: 0, y: 16, w: 12, h: 8 },
]

/* ---------- 5. 模拟交易（paper trading） ---------- */

const paperTradingPanels: PanelInstance[] = [
  panel('orderbook-1', 'orderbook'),
  panel('order-1', 'order'),
  panel('tape-1', 'tape'),
]

const paperTradingLayout: Layout = [
  { i: 'ct-orderbook-1', x: 0, y: 0, w: 4, h: 18 },
  { i: 'ct-order-1', x: 4, y: 0, w: 6, h: 18 },
  { i: 'ct-tape-1', x: 10, y: 0, w: 2, h: 18 },
]

/* ---------- 内置 WorkspacePreset ≥5（issue 验收要求） ---------- */

export const ORDERFLOW_WORKSPACE_PRESETS: WorkspacePreset[] = [
  {
    id: 'atas_scalping_default',
    name: 'ATAS 刮头皮默认',
    desc: '盘口 · 逐笔 · 订单流图 —— 高速执行密度布局',
    icon: 'speed',
    universe: 'crypto',
    panels: scalpingPanels,
    layout: scalpingLayout,
  },
  {
    id: 'atas_footprint_focus',
    name: 'ATAS 足迹聚焦',
    desc: '足迹图占主视野 + 订单流摘要侧栏',
    icon: 'grid_on',
    universe: 'crypto',
    panels: footprintFocusPanels,
    layout: footprintFocusLayout,
  },
  {
    id: 'atas_dom_focus',
    name: 'ATAS DOM 聚焦',
    desc: '盘口深度 + 流动性热力，读盘分析视角',
    icon: 'reorder',
    universe: 'crypto',
    panels: domFocusPanels,
    layout: domFocusLayout,
  },
  {
    id: 'katana_replay_review',
    name: 'Katana 回放复盘',
    desc: '订单流图 + 足迹图 + Evidence —— 复盘沉淀证据链',
    icon: 'history',
    universe: 'crypto',
    panels: replayReviewPanels,
    layout: replayReviewLayout,
  },
  {
    id: 'katana_paper_trading',
    name: 'Katana 模拟交易',
    desc: '盘口 + 持仓/挂单 + 逐笔 —— PAPER 边界内演练',
    icon: 'monetization_on',
    universe: 'crypto',
    panels: paperTradingPanels,
    layout: paperTradingLayout,
  },
]
