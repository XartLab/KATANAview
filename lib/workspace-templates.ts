// ATAS 风格工作区模板：预置面板组合 + 布局 + 市场宇宙，供"新建工作区"菜单选用
import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance } from '@/components/terminal/panel-registry'
import type { MarketUniverse } from './market-data'

export type WorkspaceTemplate = {
  id: string
  name: string
  desc: string
  icon: string
  universe: MarketUniverse
  panels: PanelInstance[]
  layout: Layout
  /** 绑定到 lib/market-case.ts 注册表的默认 MarketCase id；不设置时 ribbon 按选中标的兜底推导 */
  caseId?: string
}

/* ---------- 1. A股盯盘 ---------- */

const cnStocksPanels: PanelInstance[] = [
  { id: 'watchlist-1', type: 'watchlist' },
  { id: 'chart-1', type: 'chart' },
  { id: 'financials-1', type: 'financials' },
  { id: 'fundmetrics-1', type: 'fundmetrics' },
  { id: 'shareholding-1', type: 'shareholding' },
  { id: 'news-1', type: 'news' },
  { id: 'heatmap-1', type: 'heatmap' },
  { id: 'events-1', type: 'events' },
]

const cnStocksLayout: Layout = [
  // Row 1 — 行情概览
  { i: 'watchlist-1', x: 0, y: 0, w: 3, h: 16 },
  { i: 'chart-1', x: 3, y: 0, w: 6, h: 16 },
  { i: 'heatmap-1', x: 9, y: 0, w: 3, h: 16 },
  // Row 2 — 基本面
  { i: 'financials-1', x: 0, y: 16, w: 6, h: 12 },
  { i: 'fundmetrics-1', x: 6, y: 16, w: 3, h: 12 },
  { i: 'shareholding-1', x: 9, y: 16, w: 3, h: 12 },
  // Row 3 — 资讯 / 日历
  { i: 'news-1', x: 0, y: 28, w: 4, h: 12 },
  { i: 'events-1', x: 4, y: 28, w: 4, h: 12 },
]

/* ---------- 2. Crypto 订单流 ---------- */

const cryptoFlowPanels: PanelInstance[] = [
  { id: 'tvterminal-1', type: 'tvterminal' },
  { id: 'orderbook-1', type: 'orderbook' },
  { id: 'tape-1', type: 'tape' },
  { id: 'flowsummary-1', type: 'flowsummary' },
  { id: 'footprint-1', type: 'footprint' },
  { id: 'liquidity-1', type: 'liquidity' },
  { id: 'sentiment-1', type: 'sentiment' },
]

const cryptoFlowLayout: Layout = [
  // Row 1 — 主图 + 盘口 + 逐笔
  { i: 'tvterminal-1', x: 0, y: 0, w: 7, h: 16 },
  { i: 'orderbook-1', x: 7, y: 0, w: 3, h: 16 },
  { i: 'tape-1', x: 10, y: 0, w: 2, h: 16 },
  // Row 2 — 订单流摘要（整行细条）
  { i: 'flowsummary-1', x: 0, y: 16, w: 12, h: 3 },
  // Row 3 — 订单流 + 情绪
  { i: 'footprint-1', x: 0, y: 19, w: 7, h: 15 },
  { i: 'liquidity-1', x: 7, y: 19, w: 5, h: 15 },
  // Row 4
  { i: 'sentiment-1', x: 0, y: 34, w: 4, h: 10 },
]

/* ---------- 3. 期货订单流 ---------- */

const futuresFlowPanels: PanelInstance[] = [
  { id: 'footprint-1', type: 'footprint' },
  { id: 'orderbook-1', type: 'orderbook' },
  { id: 'tape-1', type: 'tape' },
  { id: 'chart-1', type: 'chart' },
  { id: 'liquidity-1', type: 'liquidity' },
  { id: 'alerts-1', type: 'alerts' },
]

const futuresFlowLayout: Layout = [
  // Row 1 — 足迹 + 盘口 + 逐笔 + K线
  { i: 'footprint-1', x: 0, y: 0, w: 5, h: 16 },
  { i: 'orderbook-1', x: 5, y: 0, w: 3, h: 16 },
  { i: 'tape-1', x: 8, y: 0, w: 2, h: 16 },
  { i: 'chart-1', x: 10, y: 0, w: 2, h: 16 },
  // Row 2 — 流动性 + 告警
  { i: 'liquidity-1', x: 0, y: 16, w: 8, h: 14 },
  { i: 'alerts-1', x: 8, y: 16, w: 4, h: 14 },
]

/* ---------- 4. 回测实验室 ---------- */

const backtestLabPanels: PanelInstance[] = [
  { id: 'backtest-1', type: 'backtest' },
  { id: 'portanalytics-1', type: 'portanalytics' },
  { id: 'stresstest-1', type: 'stresstest' },
  { id: 'correlation-1', type: 'correlation' },
  { id: 'vbtstats-1', type: 'vbtstats' },
  { id: 'vbtsweep-1', type: 'vbtsweep' },
  { id: 'vbtmonthly-1', type: 'vbtmonthly' },
  { id: 'vbtmaemfe-1', type: 'vbtmaemfe' },
  { id: 'journal-1', type: 'journal' },
  { id: 'evidence-1', type: 'evidence' },
]

const backtestLabLayout: Layout = [
  { i: 'vbtstats-1', x: 0, y: 0, w: 6, h: 16 },
  { i: 'vbtsweep-1', x: 6, y: 0, w: 6, h: 16 },
  { i: 'vbtmonthly-1', x: 0, y: 16, w: 7, h: 10 },
  { i: 'vbtmaemfe-1', x: 7, y: 16, w: 5, h: 10 },
  { i: 'backtest-1', x: 0, y: 26, w: 7, h: 14 },
  { i: 'portanalytics-1', x: 7, y: 26, w: 5, h: 14 },
  { i: 'journal-1', x: 0, y: 40, w: 8, h: 14 },
  { i: 'stresstest-1', x: 8, y: 40, w: 4, h: 14 },
  { i: 'correlation-1', x: 0, y: 54, w: 6, h: 12 },
  { i: 'evidence-1', x: 6, y: 54, w: 4, h: 8 },
]

/* ---------- 5. 研究桌 ---------- */

const researchDeskPanels: PanelInstance[] = [
  { id: 'screener-1', type: 'screener' },
  { id: 'viz-1', type: 'viz' },
  { id: 'rotation-1', type: 'rotation' },
  { id: 'events-1', type: 'events' },
  { id: 'intel-1', type: 'intel' },
  { id: 'correlation-1', type: 'correlation' },
  { id: 'web-1', type: 'web' },
]

const researchDeskLayout: Layout = [
  { i: 'screener-1', x: 0, y: 0, w: 4, h: 12 },
  { i: 'viz-1', x: 4, y: 0, w: 5, h: 12 },
  { i: 'rotation-1', x: 9, y: 0, w: 3, h: 12 },
  { i: 'events-1', x: 0, y: 12, w: 4, h: 12 },
  { i: 'intel-1', x: 4, y: 12, w: 4, h: 12 },
  { i: 'correlation-1', x: 8, y: 12, w: 4, h: 12 },
  { i: 'web-1', x: 0, y: 24, w: 12, h: 12 },
]

/* ---------- 空白工作区 ---------- */

export const BLANK_TEMPLATE: WorkspaceTemplate = {
  id: 'blank',
  name: '空白工作区',
  desc: '从零开始，使用「面板」菜单或命令行添加组件',
  icon: 'add_box',
  universe: 'all',
  panels: [],
  layout: [],
}

export const WORKSPACE_TEMPLATES: WorkspaceTemplate[] = [
  {
    id: 'cn-stocks',
    name: 'A股盯盘',
    desc: '自选股 · K线 · 财务 · 股东结构 · 资讯 · 日历',
    icon: 'monitoring',
    universe: 'cn',
    panels: cnStocksPanels,
    layout: cnStocksLayout,
    caseId: 'moutai-watch-demo',
  },
  {
    id: 'crypto-flow',
    name: 'Crypto订单流',
    desc: 'TV终端 · 盘口 · 逐笔 · 足迹 · 流动性 · 情绪',
    icon: 'currency_bitcoin',
    universe: 'crypto',
    panels: cryptoFlowPanels,
    layout: cryptoFlowLayout,
    caseId: 'btc-orderflow-demo',
  },
  {
    id: 'futures-flow',
    name: '期货订单流',
    desc: '足迹 · 盘口 · 逐笔 · K线 · 流动性 · 告警',
    icon: 'candlestick_chart',
    universe: 'us_futures',
    panels: futuresFlowPanels,
    layout: futuresFlowLayout,
    caseId: 'es-futures-demo',
  },
  {
    id: 'backtest-lab',
    name: '回测实验室',
    desc: '策略回测 · 组合分析 · 压力测试 · 相关性',
    icon: 'science',
    universe: 'global',
    panels: backtestLabPanels,
    layout: backtestLabLayout,
    caseId: 'ma-cross-strategy-demo',
  },
  {
    id: 'research-desk',
    name: '研究桌',
    desc: '筛选器 · 图表库 · 板块轮动 · 日历 · 情报 · 相关性',
    icon: 'travel_explore',
    universe: 'global',
    panels: researchDeskPanels,
    layout: researchDeskLayout,
    caseId: 'sector-scan-demo',
  },
]
