// DOM 列模型 —— schema 先行，UI 后置（issue #10 P0.5 §4）
// 参照 docs/ux/atas-capture/dom-ladder.md「B. DOM 列清单」。P0/P1 只实现 order-book.tsx 现有的
// 固定表格布局；本文件把"未来可插拔的列"锁定成类型，供 #12/#13 直接消费，不留死路。
//
// 铁律：本文件不涉及任何颜色语义——涨跌色恒由 --term-up/--term-down 主题变量决定。

/** DOM 列的稳定 id——对齐 ATAS Smart DOM / DOM Trader 的列清单语义 */
export type DomColumnId =
  | 'price'
  | 'bids'
  | 'asks'
  | 'bidAskLadder'
  | 'myOrders'
  | 'latestTrade'
  | 'depthChanges'
  | 'liquidityMap'
  | 'orderFlow'
  | 'footprint'
  | 'rollingFootprint'
  | 'pnlOrders'
  | 'queue'
  // Phase 2.1 —— DOM 信号列（纯只读指示，requiresOrderflow: true 且默认隐藏）
  | 'obi'
  | 'spoofing'
  | 'absorption'
  | 'walls'
  | 'gaps'
  | 'aggression'
  | 'domDelta'

export type DomColumnAlign = 'left' | 'center' | 'right'

/** 单列的静态定义：呈现属性 + 依赖声明（是否需要交易权限/订单流数据源） */
export type DomColumnDefinition = {
  id: DomColumnId
  label: string
  defaultWidth: number
  minWidth: number
  align: DomColumnAlign
  /** 该列渲染是否依赖交易账户/挂单能力（P0/P1 恒为只读展示，但列本身仍需声明依赖） */
  requiresTrading: boolean
  /** 该列渲染是否依赖 kd-feed 'liquidity'/'footprint' 等订单流 lane，而非仅 'dom' lane */
  requiresOrderflow: boolean
  /** 是否在面板首次挂载时默认可见（对齐 dom-ladder.md「v1建议：做」的列） */
  visibleByDefault: boolean
}

/** 全部列的出厂定义——顺序即 ATAS 官方出厂顺序（columnsOrder 的默认排列） */
export const DOM_COLUMN_DEFINITIONS: Record<DomColumnId, DomColumnDefinition> = {
  price: {
    id: 'price',
    label: '价格',
    defaultWidth: 72,
    minWidth: 56,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: true,
  },
  bids: {
    id: 'bids',
    label: '买盘挂单',
    defaultWidth: 88,
    minWidth: 60,
    align: 'right',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: true,
  },
  asks: {
    id: 'asks',
    label: '卖盘挂单',
    defaultWidth: 88,
    minWidth: 60,
    align: 'left',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: true,
  },
  bidAskLadder: {
    id: 'bidAskLadder',
    label: 'Bid/Ask 合并',
    defaultWidth: 140,
    minWidth: 100,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: false,
  },
  myOrders: {
    id: 'myOrders',
    label: '我的挂单',
    defaultWidth: 80,
    minWidth: 60,
    align: 'center',
    requiresTrading: true,
    requiresOrderflow: false,
    visibleByDefault: false,
  },
  latestTrade: {
    id: 'latestTrade',
    label: '最新成交量',
    defaultWidth: 72,
    minWidth: 56,
    align: 'right',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: true,
  },
  depthChanges: {
    id: 'depthChanges',
    label: '挂单变化',
    defaultWidth: 64,
    minWidth: 48,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: true,
  },
  liquidityMap: {
    id: 'liquidityMap',
    label: '流动性分布',
    defaultWidth: 160,
    minWidth: 100,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  orderFlow: {
    id: 'orderFlow',
    label: '订单流',
    defaultWidth: 120,
    minWidth: 80,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  footprint: {
    id: 'footprint',
    label: 'DOM 内嵌足迹',
    defaultWidth: 160,
    minWidth: 120,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    // 不做：footprint 只在独立面板实现，DOM 内嵌 variant 推迟（见 dom-ladder.md 行 57）
    visibleByDefault: false,
  },
  rollingFootprint: {
    id: 'rollingFootprint',
    label: '滚动足迹',
    defaultWidth: 160,
    minWidth: 120,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  pnlOrders: {
    id: 'pnlOrders',
    label: '盈亏/挂单',
    defaultWidth: 96,
    minWidth: 72,
    align: 'right',
    requiresTrading: true,
    requiresOrderflow: false,
    visibleByDefault: false,
  },
  queue: {
    id: 'queue',
    label: '排队量（模拟）',
    defaultWidth: 72,
    minWidth: 56,
    align: 'right',
    requiresTrading: false,
    requiresOrderflow: false,
    visibleByDefault: false,
  },
  // ---- Phase 2.1 信号列：只读指示徽标，默认隐藏；依赖 tape 成交 + dom 历史 ----
  obi: {
    id: 'obi',
    label: 'OBI 不平衡',
    defaultWidth: 96,
    minWidth: 72,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  spoofing: {
    id: 'spoofing',
    label: 'Spoof 撤单',
    defaultWidth: 96,
    minWidth: 72,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  absorption: {
    id: 'absorption',
    label: '吸收',
    defaultWidth: 96,
    minWidth: 72,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  walls: {
    id: 'walls',
    label: '墙单',
    defaultWidth: 96,
    minWidth: 72,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  gaps: {
    id: 'gaps',
    label: '缺口',
    defaultWidth: 96,
    minWidth: 72,
    align: 'center',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  aggression: {
    id: 'aggression',
    label: '主动买卖',
    defaultWidth: 120,
    minWidth: 88,
    align: 'right',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
  domDelta: {
    id: 'domDelta',
    label: 'DOM 累计 Δ',
    defaultWidth: 88,
    minWidth: 64,
    align: 'right',
    requiresTrading: false,
    requiresOrderflow: true,
    visibleByDefault: false,
  },
}

/** DOM 面板的一份列配置：显隐 + 顺序，随工作区/模板持久化 */
export type DomColumnConfig = {
  visible: DomColumnId[]
  order: DomColumnId[]
}

/** 出厂默认列配置——只启用 dom-ladder.md 标注"做"且 visibleByDefault 的核心列 */
export function defaultDomColumnConfig(): DomColumnConfig {
  const order = Object.keys(DOM_COLUMN_DEFINITIONS) as DomColumnId[]
  const visible = order.filter((id) => DOM_COLUMN_DEFINITIONS[id].visibleByDefault)
  return { visible, order }
}

/** 追加一列到可见集合（幂等：已可见则不重复添加），返回新对象，不修改入参 */
export function addDomColumn(config: DomColumnConfig, id: DomColumnId): DomColumnConfig {
  if (config.visible.includes(id)) return config
  return { ...config, visible: [...config.visible, id] }
}

/** 从可见集合移除一列（幂等），返回新对象，不修改入参 */
export function removeDomColumn(config: DomColumnConfig, id: DomColumnId): DomColumnConfig {
  if (!config.visible.includes(id)) return config
  return { ...config, visible: config.visible.filter((c) => c !== id) }
}

/** 重排列顺序：把 id 移动到 targetIndex（基于 order 全集，非仅 visible），返回新对象 */
export function reorderDomColumn(
  config: DomColumnConfig,
  id: DomColumnId,
  targetIndex: number,
): DomColumnConfig {
  const current = config.order.indexOf(id)
  if (current === -1) return config
  const clamped = Math.max(0, Math.min(config.order.length - 1, targetIndex))
  if (clamped === current) return config
  const next = [...config.order]
  next.splice(current, 1)
  next.splice(clamped, 0, id)
  return { ...config, order: next }
}

/** 按 order 排序后返回当前可见列的定义数组，供渲染层直接 map */
export function visibleDomColumnDefinitions(config: DomColumnConfig): DomColumnDefinition[] {
  const visibleSet = new Set(config.visible)
  return config.order.filter((id) => visibleSet.has(id)).map((id) => DOM_COLUMN_DEFINITIONS[id])
}
