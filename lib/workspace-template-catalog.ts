import type { Layout } from 'react-grid-layout'
import type { ContainerState, LinkGroup } from '@/lib/workspace-model'
// PANEL_META / PANEL_SPECS 注册表和 React 面板组件同居一文件，lib 层暂时只能整体引用；
// 把面板元数据拆成 lib 级模块后删掉这条豁免（CERE-500 遗留，见 oxlintrc.json 的 lib→components 门）。
// oxlint-disable-next-line no-restricted-imports
import { PANEL_META, PANEL_SPECS, type PanelInstance, type PanelType } from '@/components/terminal/panel-registry'
import type { MarketUniverse } from './market-data'
import { DOM_PRESETS, FOOTPRINT_PRESETS, HEATMAP_PRESETS, TAPE_PRESETS } from './orderflowPresets'

export type WorkspaceTemplateFamilyId =
  | 'market-monitor'
  | 'capital-flow'
  | 'momentum'
  | 'review-auction'
  | 'orderflow'
  | 'research'
  | 'quant-risk'
  | 'multi-asset'

export type WorkspaceTemplateFamily = {
  id: WorkspaceTemplateFamilyId
  label: string
  description: string
}

export type WorkspaceTemplateTheme = 'light' | 'dark' | 'tv'
export type WorkspaceTemplateFilterValue = string | number | boolean | string[]
export type WorkspaceTemplateFilters = Record<string, WorkspaceTemplateFilterValue>
export type WorkspaceTemplateSource = {
  kind: 'project' | 'structural-reference'
  label: string
  codeCopied: false
}

export type WorkspaceTemplate = {
  id: string
  name: string
  desc: string
  icon: string
  family: WorkspaceTemplateFamilyId
  theme: WorkspaceTemplateTheme
  source: WorkspaceTemplateSource
  universe: MarketUniverse
  panels: PanelInstance[]
  containers?: ContainerState[]
  layout: Layout
  filters?: WorkspaceTemplateFilters
  caseId?: string
}

export type WorkspaceTemplateValidationIssue = {
  code: string
  templateId: string
  message: string
  entityId?: string
}

export type WorkspaceTemplateIdentity = Pick<
  WorkspaceTemplate,
  'id' | 'name' | 'desc' | 'icon' | 'universe' | 'source'
> &
  Partial<Pick<WorkspaceTemplate, 'theme' | 'filters' | 'caseId'>>
type TemplateIdentity = WorkspaceTemplateIdentity
type PanelSeed = { type: PanelType; id?: string; group?: LinkGroup; config?: Record<string, unknown> }
type SlotSeed = { id?: string; panels: readonly PanelSeed[]; x: number; y: number; w: number; h: number }

const PROJECT_SOURCE: WorkspaceTemplateSource = {
  kind: 'project',
  label: 'KATANAview 内置工作区',
  codeCopied: false,
}
const STRUCTURAL_SOURCE: WorkspaceTemplateSource = {
  kind: 'structural-reference',
  label: '公开工作区的信息层级参考',
  codeCopied: false,
}

const OPEN_TERMINAL_UI_SOURCE: WorkspaceTemplateSource = {
  kind: 'structural-reference',
  label: 'OpenTerminalUI MIT 前端的信息层级参考（未复制代码）',
  codeCopied: false,
}

export const WORKSPACE_TEMPLATE_FAMILIES: readonly WorkspaceTemplateFamily[] = [
  { id: 'market-monitor', label: '市场监控', description: '行情、自选与盘中状态的高密度监控桌面' },
  { id: 'capital-flow', label: '资金流向', description: '资金强弱、板块轮动与订单流方向' },
  { id: 'momentum', label: '动量晋级', description: '连板、涨停与短线动量跟踪' },
  { id: 'review-auction', label: '复盘竞价', description: '收盘复盘、证据记录与集合竞价观察' },
  { id: 'orderflow', label: '订单流', description: 'DOM、逐笔、足迹与流动性协同分析' },
  { id: 'research', label: '研究发现', description: '筛选、题材、情报与外部研究素材' },
  { id: 'quant-risk', label: '量化风控', description: '回测、组合分析、压力测试与审计证据' },
  { id: 'multi-asset', label: '多资产', description: '多标的、多周期与跨资产对比' },
]

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T
  if (value && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, cloneValue(item)]),
      ) as T
    }
  }
  return value
}

export function cloneWorkspaceTemplate(template: WorkspaceTemplate): WorkspaceTemplate {
  return {
    ...template,
    source: { ...template.source },
    panels: template.panels.map((item) => ({ ...item, config: cloneValue(item.config) })),
    containers: template.containers?.map((item) => ({ ...item, memberIds: [...item.memberIds] })),
    layout: template.layout.map((item) => ({ ...item })),
    filters: template.filters ? cloneValue(template.filters) : undefined,
  }
}

function panel(type: PanelType, config?: Record<string, unknown>, group?: LinkGroup): PanelSeed {
  return { type, config, group }
}
function slot(x: number, y: number, w: number, h: number, ...panels: PanelSeed[]): SlotSeed {
  return { x, y, w, h, panels }
}

function buildTemplate(
  family: WorkspaceTemplateFamilyId,
  identity: TemplateIdentity,
  slots: readonly SlotSeed[],
): WorkspaceTemplate {
  const panels: PanelInstance[] = []
  const containers: ContainerState[] = []
  const layout: Layout[number][] = []
  const counts = new Map<PanelType, number>()
  for (const seed of slots) {
    const members = seed.panels.map((item) => {
      const count = (counts.get(item.type) ?? 0) + 1
      counts.set(item.type, count)
      return { seed: item, id: item.id ?? `${item.type}-${count}` }
    })
    const containerId = seed.id ?? `ct-${members[0].id}`
    const memberIds = members.map((item) => item.id)
    for (const member of members) {
      panels.push({
        id: member.id,
        type: member.seed.type,
        containerId,
        group: member.seed.group === undefined ? 'A' : member.seed.group,
        config: cloneValue(member.seed.config ?? {}),
      })
    }
    containers.push({ id: containerId, memberIds, activeId: memberIds[0] })
    const minW = Math.max(...members.map((item) => PANEL_META[item.seed.type].minW))
    const minH = Math.max(...members.map((item) => PANEL_META[item.seed.type].minH))
    layout.push({ i: containerId, x: seed.x, y: seed.y, w: seed.w, h: seed.h, minW, minH })
  }
  return {
    ...identity,
    family,
    theme: identity.theme ?? 'dark',
    source: { ...identity.source },
    panels,
    containers,
    layout,
    filters: identity.filters ? cloneValue(identity.filters) : undefined,
  }
}

const MARKET_MONITOR_ARCHETYPES = {
  stocks: [
    slot(0, 0, 12, 10, panel('marketoverview')),
    slot(0, 10, 12, 8, panel('indexstrip')),
    slot(0, 18, 3, 16, panel('watchlist')),
    slot(3, 18, 6, 16, panel('chart')),
    slot(9, 18, 3, 16, panel('heatmap')),
    slot(0, 34, 6, 12, panel('financials')),
    slot(6, 34, 3, 12, panel('fundmetrics')),
    slot(9, 34, 3, 12, panel('shareholding')),
    slot(0, 46, 6, 12, panel('news')),
    slot(6, 46, 6, 12, panel('events')),
    slot(8, 58, 4, 10, panel('marketscan')),
  ],
  intraday: [
    slot(0, 0, 3, 16, panel('watchlist')),
    slot(3, 0, 6, 16, panel('chart')),
    slot(9, 0, 3, 16, panel('orderbook')),
    slot(0, 16, 3, 12, panel('tape')),
    slot(3, 16, 5, 12, panel('screener')),
    slot(8, 16, 4, 12, panel('sentiment')),
    slot(0, 28, 6, 10, panel('news')),
    slot(6, 28, 6, 10, panel('alerts')),
  ],
  global: [
    slot(0, 0, 4, 16, panel('watchlist')),
    slot(4, 0, 8, 16, panel('chart')),
    slot(0, 16, 6, 12, panel('heatmap')),
    slot(6, 16, 6, 12, panel('fx')),
    slot(0, 28, 6, 12, panel('events')),
    slot(6, 28, 6, 12, panel('news')),
  ],
  etf: [
    slot(0, 0, 12, 10, panel('marketoverview')),
    slot(0, 10, 12, 8, panel('indexstrip')),
    slot(0, 18, 3, 16, panel('watchlist')),
    slot(3, 18, 6, 16, panel('chart')),
    slot(9, 18, 3, 16, panel('heatmap')),
    slot(0, 34, 6, 12, panel('financials')),
    slot(6, 34, 3, 12, panel('fundmetrics')),
    slot(9, 34, 3, 12, panel('shareholding')),
    slot(0, 46, 6, 12, panel('dividends')),
    slot(6, 46, 6, 12, panel('news')),
    slot(0, 58, 6, 10, panel('events')),
    slot(6, 58, 6, 10, panel('marketscan')),
  ],
} as const
export function buildMarketMonitorTemplate(
  variant: keyof typeof MARKET_MONITOR_ARCHETYPES,
  identity: TemplateIdentity,
): WorkspaceTemplate {
  return buildTemplate('market-monitor', identity, MARKET_MONITOR_ARCHETYPES[variant])
}

const CAPITAL_FLOW_ARCHETYPES = {
  intraday: [
    slot(0, 0, 12, 3, panel('flowsummary')),
    slot(0, 3, 6, 16, panel('orderflowchart')),
    slot(6, 3, 6, 16, panel('heatmap')),
    slot(0, 19, 6, 12, panel('screener')),
    slot(6, 19, 6, 12, panel('chart')),
  ],
  theme: [
    slot(0, 0, 6, 14, panel('heatmap')),
    slot(6, 0, 6, 14, panel('rotation')),
    slot(0, 14, 6, 12, panel('screener')),
    slot(6, 14, 6, 12, panel('fundmetrics')),
    slot(0, 26, 6, 12, panel('intel')),
    slot(6, 26, 6, 12, panel('news')),
  ],
} as const
export function buildCapitalFlowTemplate(
  variant: keyof typeof CAPITAL_FLOW_ARCHETYPES,
  identity: TemplateIdentity,
): WorkspaceTemplate {
  return buildTemplate('capital-flow', identity, CAPITAL_FLOW_ARCHETYPES[variant])
}

const MOMENTUM_ARCHETYPES = {
  ladder: [
    slot(0, 0, 6, 14, panel('screener')),
    slot(6, 0, 6, 14, panel('sentiment')),
    slot(0, 14, 4, 14, panel('watchlist')),
    slot(4, 14, 8, 14, panel('chart')),
    slot(0, 28, 6, 12, panel('news')),
    slot(6, 28, 6, 12, panel('events')),
  ],
  promotion: [
    slot(0, 0, 5, 14, panel('screener')),
    slot(5, 0, 7, 14, panel('chart')),
    slot(0, 14, 6, 12, panel('heatmap')),
    slot(6, 14, 6, 12, panel('sentiment')),
    slot(0, 26, 6, 10, panel('alerts')),
    slot(6, 26, 6, 10, panel('news')),
  ],
} as const
export function buildMomentumTemplate(
  variant: keyof typeof MOMENTUM_ARCHETYPES,
  identity: TemplateIdentity,
): WorkspaceTemplate {
  return buildTemplate('momentum', identity, MOMENTUM_ARCHETYPES[variant])
}

const REVIEW_AUCTION_ARCHETYPES = {
  review: [
    slot(0, 0, 6, 14, panel('journal')),
    slot(6, 0, 6, 14, panel('evidence')),
    slot(0, 14, 8, 14, panel('chart')),
    slot(8, 14, 4, 14, panel('sentiment')),
    slot(0, 28, 6, 12, panel('events')),
    slot(6, 28, 6, 12, panel('news')),
  ],
  auction: [
    slot(0, 0, 5, 14, panel('screener')),
    slot(5, 0, 7, 14, panel('chart')),
    slot(0, 14, 4, 14, panel('orderbook')),
    slot(4, 14, 4, 14, panel('tape')),
    slot(8, 14, 4, 14, panel('sentiment')),
    slot(0, 28, 12, 8, panel('alerts')),
  ],
} as const
export function buildReviewAuctionTemplate(
  variant: keyof typeof REVIEW_AUCTION_ARCHETYPES,
  identity: TemplateIdentity,
): WorkspaceTemplate {
  return buildTemplate('review-auction', identity, REVIEW_AUCTION_ARCHETYPES[variant])
}

const DOM_CONFIG = { columns: DOM_PRESETS[0].columns, mode: 'onlyDom', autoCentre: true }
const FOOTPRINT_BID_ASK_CONFIG = { ...FOOTPRINT_PRESETS[0].settings }
const FOOTPRINT_DELTA_CONFIG = { ...FOOTPRINT_PRESETS[1].settings }
const TAPE_STANDARD_CONFIG = {
  largeThreshold: TAPE_PRESETS[0].blockSize,
  aggregate: TAPE_PRESETS[0].showCumulativeTicks,
}
const TAPE_HUNTER_CONFIG = {
  largeThreshold: TAPE_PRESETS[1].blockSize,
  aggregate: TAPE_PRESETS[1].showCumulativeTicks,
}
const LIQUIDITY_STANDARD_CONFIG = { intensity: HEATMAP_PRESETS[0].intensity, intensityMode: 'adaptive' }
const LIQUIDITY_CONTRAST_CONFIG = { intensity: HEATMAP_PRESETS[1].intensity, intensityMode: 'max' }
const ORDERFLOW_ARCHETYPES = {
  crypto: [
    slot(0, 0, 7, 16, panel('tvterminal')),
    slot(7, 0, 3, 16, panel('orderbook', DOM_CONFIG)),
    slot(10, 0, 2, 16, panel('tape', TAPE_STANDARD_CONFIG)),
    slot(0, 16, 12, 3, panel('flowsummary')),
    slot(0, 19, 6, 15, panel('footprint', FOOTPRINT_BID_ASK_CONFIG)),
    slot(6, 19, 6, 15, panel('liquidity', LIQUIDITY_STANDARD_CONFIG)),
  ],
  futures: [
    slot(0, 0, 4, 16, panel('footprint', FOOTPRINT_DELTA_CONFIG)),
    slot(4, 0, 3, 16, panel('orderbook', DOM_CONFIG)),
    slot(7, 0, 2, 16, panel('tape', TAPE_STANDARD_CONFIG)),
    slot(9, 0, 3, 16, panel('chart')),
    slot(0, 16, 8, 14, panel('liquidity', LIQUIDITY_STANDARD_CONFIG)),
    slot(8, 16, 4, 14, panel('alerts')),
  ],
  fno: [
    slot(0, 0, 4, 16, panel('options')),
    slot(4, 0, 4, 16, panel('optanalytics')),
    slot(8, 0, 4, 16, panel('chart')),
    slot(0, 16, 4, 16, panel('orderbook', DOM_CONFIG)),
    slot(4, 16, 4, 16, panel('footprint', FOOTPRINT_DELTA_CONFIG)),
    slot(8, 16, 4, 16, panel('tape', TAPE_STANDARD_CONFIG)),
    slot(0, 32, 12, 12, panel('order')),
  ],
  dom: [
    slot(0, 0, 5, 20, panel('orderbook', DOM_CONFIG)),
    slot(5, 0, 3, 20, panel('tape', TAPE_HUNTER_CONFIG)),
    slot(8, 0, 4, 20, panel('order')),
    slot(0, 20, 12, 14, panel('orderflowchart')),
  ],
  footprint: [
    slot(0, 0, 6, 22, panel('footprint', FOOTPRINT_BID_ASK_CONFIG)),
    slot(6, 0, 6, 22, panel('flowsummary')),
    slot(0, 22, 8, 14, panel('orderflowchart')),
    slot(8, 22, 4, 14, panel('sentiment')),
    slot(0, 36, 12, 8, panel('evidence')),
  ],
  liquidity: [
    slot(0, 0, 8, 20, panel('liquidity', LIQUIDITY_CONTRAST_CONFIG)),
    slot(8, 0, 4, 20, panel('orderbook', DOM_CONFIG)),
    slot(0, 20, 4, 16, panel('tape', TAPE_HUNTER_CONFIG)),
    slot(4, 20, 8, 16, panel('orderflowchart')),
    slot(0, 36, 6, 8, panel('alerts')),
    slot(6, 36, 6, 8, panel('flowsummary')),
  ],
} as const
export function buildOrderflowTemplate(
  variant: keyof typeof ORDERFLOW_ARCHETYPES,
  identity: TemplateIdentity,
): WorkspaceTemplate {
  return buildTemplate('orderflow', identity, ORDERFLOW_ARCHETYPES[variant])
}

const RESEARCH_ARCHETYPES = {
  desk: [
    slot(0, 0, 4, 12, panel('screener')),
    slot(4, 0, 4, 12, panel('viz')),
    slot(8, 0, 4, 12, panel('rotation')),
    slot(0, 12, 4, 12, panel('events')),
    slot(4, 12, 4, 12, panel('intel')),
    slot(8, 12, 4, 12, panel('correlation')),
    slot(0, 24, 12, 12, panel('web')),
  ],
  radar: [
    slot(0, 0, 6, 14, panel('heatmap')),
    slot(6, 0, 6, 14, panel('rotation')),
    slot(0, 14, 6, 12, panel('screener')),
    slot(6, 14, 6, 12, panel('intel')),
    slot(0, 26, 6, 12, panel('news')),
    slot(6, 26, 6, 12, panel('events')),
  ],
} as const
export function buildResearchTemplate(
  variant: keyof typeof RESEARCH_ARCHETYPES,
  identity: TemplateIdentity,
): WorkspaceTemplate {
  return buildTemplate('research', identity, RESEARCH_ARCHETYPES[variant])
}

const QUANT_RISK_ARCHETYPE = [
  slot(0, 0, 6, 16, panel('vbtstats')),
  slot(6, 0, 6, 16, panel('vbtsweep')),
  slot(0, 16, 6, 12, panel('vbtmonthly')),
  slot(6, 16, 6, 12, panel('vbtmaemfe')),
  slot(0, 28, 6, 14, panel('backtest')),
  slot(6, 28, 6, 14, panel('portanalytics')),
  slot(0, 42, 6, 14, panel('journal')),
  slot(6, 42, 6, 14, panel('stresstest')),
  slot(0, 56, 6, 12, panel('correlation')),
  slot(6, 56, 6, 12, panel('evidence')),
] as const
export function buildQuantRiskTemplate(identity: TemplateIdentity): WorkspaceTemplate {
  return buildTemplate('quant-risk', identity, QUANT_RISK_ARCHETYPE)
}

const MULTI_ASSET_ARCHETYPE = [
  slot(0, 0, 4, 16, panel('watchlist')),
  slot(4, 0, 4, 16, panel('chart', { timeframe: '1D' }, 'A')),
  slot(8, 0, 4, 16, panel('chart', { timeframe: '1D' }, 'B')),
  slot(0, 16, 6, 16, panel('chart', { timeframe: '1D' }, 'C')),
  slot(6, 16, 6, 16, panel('chart', { timeframe: '1D' }, 'D')),
  slot(0, 32, 6, 12, panel('correlation')),
  slot(6, 32, 6, 12, panel('fx')),
  slot(0, 44, 6, 12, panel('options', { symbol: 'SPY' }, null)),
  slot(6, 44, 6, 12, panel('fundmetrics')),
] as const
export function buildMultiAssetTemplate(identity: TemplateIdentity): WorkspaceTemplate {
  return buildTemplate('multi-asset', identity, MULTI_ASSET_ARCHETYPE)
}

const FAMILY_TEMPLATES: Record<WorkspaceTemplateFamilyId, WorkspaceTemplate[]> = {
  'market-monitor': [
    buildMarketMonitorTemplate('stocks', {
      id: 'cn-stocks', name: 'A股盯盘', desc: '自选股、行情、基本面与资讯的一体化监控桌面',
      icon: 'monitoring', universe: 'cn', caseId: 'moutai-watch-demo',
      filters: { market: 'cn', session: 'regular' }, source: OPEN_TERMINAL_UI_SOURCE,
    }),
    buildMarketMonitorTemplate('intraday', {
      id: 'intraday-overview', name: '盘中综合', desc: '盘中行情、盘口、筛选与告警的综合视图',
      icon: 'space_dashboard', universe: 'cn', filters: { market: 'cn', session: 'regular' }, source: STRUCTURAL_SOURCE,
    }),
    buildMarketMonitorTemplate('global', {
      id: 'global-indices', name: '全球指数', desc: '全球指数、外汇与市场事件的跨时区概览',
      icon: 'public', universe: 'global', filters: { market: 'global', session: 'all' }, source: STRUCTURAL_SOURCE,
    }),
    buildMarketMonitorTemplate('etf', {
      id: 'etf-monitor', name: 'ETF 资产监控', desc: 'ETF 行情、成分观察、基本面、股息与资讯联动',
      icon: 'account_balance', universe: 'etf', filters: { market: 'etf', session: 'regular' }, source: OPEN_TERMINAL_UI_SOURCE,
    }),
    buildMarketMonitorTemplate('global', {
      id: 'forex-monitor', name: '外汇工作台', desc: '主要货币对、全球事件与外汇状态监控',
      icon: 'currency_exchange', universe: 'forex', filters: { market: 'forex', session: 'all' }, source: OPEN_TERMINAL_UI_SOURCE,
    }),
    buildMarketMonitorTemplate('global', {
      id: 'commodity-monitor', name: '商品工作台', desc: '黄金、原油与跨市场事件的商品监控',
      icon: 'oil_barrel', universe: 'commodity', filters: { market: 'commodity', session: 'all' }, source: OPEN_TERMINAL_UI_SOURCE,
    }),
  ],
  'capital-flow': [
    buildCapitalFlowTemplate('intraday', {
      id: 'intraday-capital-flow', name: '盘中资金动向', desc: '订单流摘要、市场热力与资金方向联动观察',
      icon: 'waterfall_chart', universe: 'cn', filters: { market: 'cn', session: 'regular' }, source: STRUCTURAL_SOURCE,
    }),
    buildCapitalFlowTemplate('theme', {
      id: 'theme-capital-flow', name: '题材资金', desc: '题材热力、板块轮动与资金线索研究',
      icon: 'hub', universe: 'cn', filters: { market: 'cn', scope: 'themes' }, source: STRUCTURAL_SOURCE,
    }),
  ],
  momentum: [
    buildMomentumTemplate('ladder', {
      id: 'limit-up-ladder', name: '连板天梯', desc: '连板梯队、情绪与个股走势协同跟踪',
      icon: 'stairs', universe: 'cn', filters: { market: 'cn', scope: 'limit-up' }, source: STRUCTURAL_SOURCE,
    }),
    buildMomentumTemplate('promotion', {
      id: 'limit-up-promotion', name: '涨停晋级', desc: '涨停晋级候选、热度与风险告警',
      icon: 'trending_up', universe: 'cn', filters: { market: 'cn', scope: 'promotion' }, source: STRUCTURAL_SOURCE,
    }),
  ],
  'review-auction': [
    buildReviewAuctionTemplate('review', {
      id: 'daily-review', name: '每日复盘', desc: '行情复盘、交易日志与证据归档',
      icon: 'history_edu', universe: 'cn', filters: { market: 'cn', session: 'close' }, source: STRUCTURAL_SOURCE,
    }),
    buildReviewAuctionTemplate('auction', {
      id: 'call-auction', name: '集合竞价', desc: '竞价筛选、盘口变化与开盘风险提示',
      icon: 'timer', universe: 'cn', filters: { market: 'cn', session: 'auction' }, source: STRUCTURAL_SOURCE,
    }),
  ],
  orderflow: [
    buildOrderflowTemplate('crypto', {
      id: 'crypto-flow', name: 'Crypto订单流', desc: '终端、DOM、逐笔、足迹与流动性协同',
      icon: 'currency_bitcoin', universe: 'crypto', caseId: 'btc-orderflow-demo',
      filters: { market: 'crypto', session: 'all' }, source: PROJECT_SOURCE,
    }),
    buildOrderflowTemplate('futures', {
      id: 'futures-flow', name: '期货订单流', desc: '足迹、DOM、逐笔与流动性联动',
      icon: 'candlestick_chart', universe: 'us_futures', caseId: 'es-futures-demo',
      filters: { market: 'us_futures', session: 'regular' }, source: PROJECT_SOURCE,
    }),
    buildOrderflowTemplate('fno', {
      id: 'fno-workbench', name: 'FNO 期权期货', desc: '期权链、希腊值、期货盘口与足迹执行联动',
      icon: 'account_tree', universe: 'us_futures', caseId: 'fno-demo',
      filters: { market: 'us_futures', session: 'regular' }, source: OPEN_TERMINAL_UI_SOURCE,
    }),
    buildOrderflowTemplate('dom', {
      id: 'dom-scalp', name: 'DOM Scalp', desc: 'DOM 执行、逐笔与订单流图的紧凑组合',
      icon: 'speed', universe: 'crypto', source: PROJECT_SOURCE,
    }),
    buildOrderflowTemplate('footprint', {
      id: 'footprint-focus', name: 'Footprint Focus', desc: '足迹主视野、订单流摘要与证据记录',
      icon: 'grid_on', universe: 'crypto', source: PROJECT_SOURCE,
    }),
    buildOrderflowTemplate('liquidity', {
      id: 'liquidity-hunter', name: 'Liquidity Hunter', desc: '高对比流动性、DOM 与大单逐笔追踪',
      icon: 'gradient', universe: 'crypto', source: PROJECT_SOURCE,
    }),
  ],
  research: [
    buildResearchTemplate('desk', {
      id: 'research-desk', name: '研究桌', desc: '筛选、可视化、轮动、情报与网页资料',
      icon: 'travel_explore', universe: 'global', caseId: 'sector-scan-demo', source: PROJECT_SOURCE,
    }),
    buildResearchTemplate('radar', {
      id: 'theme-radar', name: '题材雷达', desc: '题材热力、轮动与事件情报发现',
      icon: 'radar', universe: 'cn', filters: { market: 'cn', scope: 'themes' }, source: STRUCTURAL_SOURCE,
    }),
  ],
  'quant-risk': [
    buildQuantRiskTemplate({
      id: 'backtest-lab', name: '回测实验室', desc: '策略回测、参数扫描、组合分析与风险证据',
      icon: 'science', universe: 'global', caseId: 'ma-cross-strategy-demo', source: PROJECT_SOURCE,
    }),
  ],
  'multi-asset': [
    buildMultiAssetTemplate({
      id: 'multi-symbol-compare', name: '多股对比', desc: '四组标的走势、相关性与跨资产状态对比',
      icon: 'compare_arrows', universe: 'global', filters: { market: 'global', session: 'all' }, source: STRUCTURAL_SOURCE,
    }),
  ],
}

export const WORKSPACE_TEMPLATES: WorkspaceTemplate[] = WORKSPACE_TEMPLATE_FAMILIES.flatMap(
  (family) => FAMILY_TEMPLATES[family.id],
)
export const BLANK_TEMPLATE: WorkspaceTemplate = {
  id: 'blank', name: '空白工作区', desc: '从零开始，使用「面板」菜单或命令行添加组件', icon: 'add_box',
  family: 'market-monitor', theme: 'dark', source: { ...PROJECT_SOURCE }, universe: 'all',
  panels: [], containers: [], layout: [],
}

function issue(
  template: WorkspaceTemplate,
  code: string,
  message: string,
  entityId?: string,
): WorkspaceTemplateValidationIssue {
  return { code, templateId: template.id, message, entityId }
}
function implicitContainers(panels: readonly PanelInstance[]): ContainerState[] {
  const membersByContainer = new Map<string, string[]>()
  for (const item of panels) {
    const members = membersByContainer.get(item.containerId) ?? []
    members.push(item.id)
    membersByContainer.set(item.containerId, members)
  }
  return Array.from(membersByContainer, ([id, memberIds]) => ({ id, memberIds, activeId: memberIds[0] }))
}
function rectanglesOverlap(first: Layout[number], second: Layout[number]): boolean {
  return first.x < second.x + second.w && second.x < first.x + first.w &&
    first.y < second.y + second.h && second.y < first.y + first.h
}

export function validateWorkspaceTemplate(template: WorkspaceTemplate): WorkspaceTemplateValidationIssue[] {
  const issues: WorkspaceTemplateValidationIssue[] = []
  const panelIds = new Set<string>()
  const panelsById = new Map<string, PanelInstance>()
  const panelsByType = new Map<string, string[]>()
  for (const item of template.panels) {
    if (panelIds.has(item.id)) issues.push(issue(template, 'duplicate-panel-id', `面板 id 重复：${item.id}`, item.id))
    panelIds.add(item.id)
    panelsById.set(item.id, item)
    const type = item.type as string
    if (!Object.prototype.hasOwnProperty.call(PANEL_META, type)) {
      issues.push(issue(template, 'unknown-panel-type', `未知面板类型：${type}`, item.id))
      continue
    }
    const instances = panelsByType.get(type) ?? []
    instances.push(item.id)
    panelsByType.set(type, instances)
  }
  for (const [type, ids] of panelsByType) {
    const spec = PANEL_SPECS.find((candidate) => candidate.type === type)
    if (ids.length > 1 && spec && !spec.multiInstance) {
      issues.push(issue(template, 'singleton-multiplicity', `单例面板 ${type} 出现 ${ids.length} 次`, ids.join(',')))
    }
  }

  const containers = template.containers === undefined ? implicitContainers(template.panels) : template.containers
  const containerIds = new Set<string>()
  const containersById = new Map<string, ContainerState>()
  const membershipCount = new Map<string, number>()
  for (const container of containers) {
    if (containerIds.has(container.id)) {
      issues.push(issue(template, 'duplicate-container-id', `容器 id 重复：${container.id}`, container.id))
    }
    containerIds.add(container.id)
    containersById.set(container.id, container)
    if (container.memberIds.length === 0) issues.push(issue(template, 'empty-container', '容器没有成员', container.id))
    const localMembers = new Set<string>()
    for (const memberId of container.memberIds) {
      if (localMembers.has(memberId)) {
        issues.push(issue(template, 'duplicate-container-member', `容器成员重复：${memberId}`, container.id))
      }
      localMembers.add(memberId)
      membershipCount.set(memberId, (membershipCount.get(memberId) ?? 0) + 1)
      const member = panelsById.get(memberId)
      if (!member) issues.push(issue(template, 'unknown-container-member', `容器引用未知面板：${memberId}`, container.id))
      else if (member.containerId !== container.id) {
        issues.push(issue(template, 'mismatched-panel-container', `面板 ${memberId} 声明属于 ${member.containerId}`, container.id))
      }
    }
    if (!localMembers.has(container.activeId) || !panelsById.has(container.activeId)) {
      issues.push(issue(template, 'invalid-active-panel', `容器激活面板无效：${container.activeId}`, container.id))
    }
  }
  for (const item of template.panels) {
    if (!containersById.has(item.containerId)) {
      issues.push(issue(template, 'missing-panel-container', `面板缺少容器：${item.containerId}`, item.id))
    }
    const count = membershipCount.get(item.id) ?? 0
    if (count !== 1) issues.push(issue(template, 'panel-membership-count', `面板成员计数应为 1，实际 ${count}`, item.id))
  }

  const layoutIds = new Set<string>()
  const layoutsById = new Map<string, Layout[number]>()
  for (const item of template.layout) {
    if (layoutIds.has(item.i)) issues.push(issue(template, 'duplicate-layout-id', `布局 id 重复：${item.i}`, item.i))
    layoutIds.add(item.i)
    layoutsById.set(item.i, item)
    if (!containersById.has(item.i)) issues.push(issue(template, 'orphan-layout', '布局没有对应容器', item.i))
    if (item.x < 0 || item.y < 0 || item.w <= 0 || item.h <= 0 || item.x + item.w > 12) {
      issues.push(issue(template, 'invalid-layout-geometry', '布局超出 12 列边界', item.i))
    }
  }
  for (const container of containers) {
    if (!layoutsById.has(container.id)) issues.push(issue(template, 'missing-layout', '容器缺少布局', container.id))
  }
  for (let index = 0; index < template.layout.length; index += 1) {
    for (let other = index + 1; other < template.layout.length; other += 1) {
      if (rectanglesOverlap(template.layout[index], template.layout[other])) {
        issues.push(issue(template, 'overlapping-layout', `布局重叠：${template.layout[index].i} / ${template.layout[other].i}`, template.layout[index].i))
      }
    }
  }
  for (const container of containers) {
    const item = layoutsById.get(container.id)
    if (!item) continue
    const memberMeta = container.memberIds
      .map((id) => panelsById.get(id))
      .filter((member): member is PanelInstance => member !== undefined)
      .map((member) => PANEL_META[member.type])
      .filter((meta) => meta !== undefined)
    const requiredMinW = memberMeta.length ? Math.max(...memberMeta.map((meta) => meta.minW)) : 0
    const requiredMinH = memberMeta.length ? Math.max(...memberMeta.map((meta) => meta.minH)) : 0
    const effectiveMinW = Math.max(requiredMinW, item.minW ?? 0)
    const effectiveMinH = Math.max(requiredMinH, item.minH ?? 0)
    if ((item.minW !== undefined && item.minW < requiredMinW) || item.w < effectiveMinW) {
      issues.push(issue(template, 'minimum-width', `容器宽度低于面板最小值 ${effectiveMinW}`, container.id))
    }
    if ((item.minH !== undefined && item.minH < requiredMinH) || item.h < effectiveMinH) {
      issues.push(issue(template, 'minimum-height', `容器高度低于面板最小值 ${effectiveMinH}`, container.id))
    }
  }
  return issues
}

export function validateWorkspaceTemplateCatalog(
  templates: readonly WorkspaceTemplate[] = WORKSPACE_TEMPLATES,
): WorkspaceTemplateValidationIssue[] {
  const issues: WorkspaceTemplateValidationIssue[] = []
  const ids = new Set<string>()
  const familyCounts = new Map<WorkspaceTemplateFamilyId, number>(
    WORKSPACE_TEMPLATE_FAMILIES.map((family) => [family.id, 0]),
  )
  for (const template of templates) {
    if (ids.has(template.id)) issues.push(issue(template, 'duplicate-template-id', `模板 id 重复：${template.id}`, template.id))
    ids.add(template.id)
    if (!familyCounts.has(template.family)) {
      issues.push(issue(template, 'unknown-family', `未知模板族：${template.family}`, template.family))
    } else {
      familyCounts.set(template.family, (familyCounts.get(template.family) ?? 0) + 1)
    }
    issues.push(...validateWorkspaceTemplate(template))
  }
  for (const [family, count] of familyCounts) {
    if (count === 0) issues.push({ code: 'empty-family', templateId: '', entityId: family, message: `模板族为空：${family}` })
  }
  return issues
}
