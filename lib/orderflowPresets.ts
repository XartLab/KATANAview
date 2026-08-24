// orderflowPresets —— 订单流面板配置预设。
// Workspace 模板目录由 workspace-template-catalog.ts 统一定义；这里仅保留 DOM / Footprint /
// Heatmap / Tape 的具名配置快照，供目录 archetype 组合复用，不另立工作区模板注册表。

import { defaultDomColumnConfig, type DomColumnConfig } from './dom-columns'
import { defaultFootprintSettings, type FootprintSettings } from './footprint-modes'
import { INTERACTION_TOKENS } from './interactionTokens'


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

