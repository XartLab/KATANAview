// Desk 预设：以声明式面板列表描述初始停靠布局。
// 通过 api.addPanel 的 position/referencePanel 指令编程式构建，
// 比手写 dockview 序列化 JSON 更健壮、可读。

export type PanelPlacement = {
  /** 该面板实例的唯一 id（同一 desk 内唯一） */
  id: string
  /** 面板类型（对应 PanelRegistry 中已注册的 type） */
  type: string
  /** 标题覆盖（默认用面板定义的 title） */
  title?: string
  /** 面板参数，如锁定的 symbol */
  params?: Record<string, unknown>
  /** 相对已有面板的方位；首个面板留空 */
  position?: {
    referencePanel: string
    direction: 'left' | 'right' | 'above' | 'below' | 'within'
  }
}

export type DeskPreset = {
  id: string
  name: string
  icon: string
  description: string
  panels: PanelPlacement[]
}

/**
 * Live Market Desk — 实时盯盘工作台
 * 左：自选 + 数据源；中：主图 + 逐笔；右：盘口 + 迷你图
 */
const live: DeskPreset = {
  id: 'live',
  name: '实时盯盘',
  icon: 'monitoring',
  description: '主图、盘口、逐笔、自选',
  panels: [
    { id: 'watchlist', type: 'watchlist' },
    {
      id: 'source',
      type: 'source',
      position: { referencePanel: 'watchlist', direction: 'below' },
    },
    {
      id: 'chart',
      type: 'workbench',
      position: { referencePanel: 'watchlist', direction: 'right' },
    },
    {
      id: 'tape',
      type: 'tape',
      position: { referencePanel: 'chart', direction: 'below' },
    },
    {
      id: 'orderbook',
      type: 'orderbook',
      position: { referencePanel: 'chart', direction: 'right' },
    },
    {
      id: 'minichart',
      type: 'minichart',
      position: { referencePanel: 'orderbook', direction: 'below' },
    },
  ],
}

/**
 * Security Research Desk — 个股研究工作台
 * 左：概览 + 自选；中：主图 + 资讯；右：风险 + 运行证据
 */
const research: DeskPreset = {
  id: 'research',
  name: '个股研究',
  icon: 'query_stats',
  description: '概览、资讯、风险、运行证据',
  panels: [
    { id: 'overview', type: 'overview' },
    {
      id: 'watchlist',
      type: 'watchlist',
      position: { referencePanel: 'overview', direction: 'below' },
    },
    {
      id: 'chart',
      type: 'workbench',
      position: { referencePanel: 'overview', direction: 'right' },
    },
    {
      id: 'news',
      type: 'news',
      position: { referencePanel: 'chart', direction: 'below' },
    },
    {
      id: 'risk',
      type: 'risk',
      position: { referencePanel: 'chart', direction: 'right' },
    },
    {
      id: 'evidence',
      type: 'evidence',
      position: { referencePanel: 'risk', direction: 'below' },
    },
  ],
}

export const DESK_PRESETS: DeskPreset[] = [live, research]

export function getPreset(id: string): DeskPreset {
  return DESK_PRESETS.find((d) => d.id === id) ?? live
}
