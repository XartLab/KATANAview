// ATAS 风格工作区模板：预置面板组合 + 布局 + 市场宇宙，供"新建工作区"菜单选用
// v2 形状（issue #6）：每个 PanelInstance 携带 containerId/group/config；本片模板不做 tab 堆叠策展
// （每面板各自一个单 tab 容器，与 issue #6 前的视觉效果等价），layout 的 `i` 键改指向 containerId。
import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance } from '@/components/terminal/panel-registry'
import type { MarketUniverse } from './market-data'
import { ORDERFLOW_WORKSPACE_PRESETS } from './orderflowPresets'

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

// 面板 id 与其单 tab 容器 id 的命名约定：容器 id = `ct-${面板id}`，与 dashboard.tsx 的
// DEFAULT_PANELS/DEFAULT_LAYOUT 一致，方便跨模板 / 默认工作区对照阅读。
function panel(id: string, type: PanelInstance['type']): PanelInstance {
  return { id, type, containerId: `ct-${id}`, group: 'A', config: {} }
}

/* ---------- 1. A股盯盘 ---------- */

const cnStocksPanels: PanelInstance[] = [
  panel('watchlist-1', 'watchlist'),
  panel('chart-1', 'chart'),
  panel('financials-1', 'financials'),
  panel('fundmetrics-1', 'fundmetrics'),
  panel('shareholding-1', 'shareholding'),
  panel('news-1', 'news'),
  panel('heatmap-1', 'heatmap'),
  panel('events-1', 'events'),
]

const cnStocksLayout: Layout = [
  // Row 1 — 行情概览
  { i: 'ct-watchlist-1', x: 0, y: 0, w: 3, h: 16 },
  { i: 'ct-chart-1', x: 3, y: 0, w: 6, h: 16 },
  { i: 'ct-heatmap-1', x: 9, y: 0, w: 3, h: 16 },
  // Row 2 — 基本面
  { i: 'ct-financials-1', x: 0, y: 16, w: 6, h: 12 },
  { i: 'ct-fundmetrics-1', x: 6, y: 16, w: 3, h: 12 },
  { i: 'ct-shareholding-1', x: 9, y: 16, w: 3, h: 12 },
  // Row 3 — 资讯 / 日历
  { i: 'ct-news-1', x: 0, y: 28, w: 4, h: 12 },
  { i: 'ct-events-1', x: 4, y: 28, w: 4, h: 12 },
]

/* ---------- 2. Crypto 订单流 ---------- */

const cryptoFlowPanels: PanelInstance[] = [
  panel('tvterminal-1', 'tvterminal'),
  panel('orderbook-1', 'orderbook'),
  panel('tape-1', 'tape'),
  panel('flowsummary-1', 'flowsummary'),
  panel('footprint-1', 'footprint'),
  panel('liquidity-1', 'liquidity'),
  panel('sentiment-1', 'sentiment'),
]

const cryptoFlowLayout: Layout = [
  // Row 1 — 主图 + 盘口 + 逐笔
  { i: 'ct-tvterminal-1', x: 0, y: 0, w: 7, h: 16 },
  { i: 'ct-orderbook-1', x: 7, y: 0, w: 3, h: 16 },
  { i: 'ct-tape-1', x: 10, y: 0, w: 2, h: 16 },
  // Row 2 — 订单流摘要（整行细条）
  { i: 'ct-flowsummary-1', x: 0, y: 16, w: 12, h: 3 },
  // Row 3 — 订单流 + 情绪
  { i: 'ct-footprint-1', x: 0, y: 19, w: 7, h: 15 },
  { i: 'ct-liquidity-1', x: 7, y: 19, w: 5, h: 15 },
  // Row 4
  { i: 'ct-sentiment-1', x: 0, y: 34, w: 4, h: 10 },
]

/* ---------- 3. 期货订单流 ---------- */

const futuresFlowPanels: PanelInstance[] = [
  panel('footprint-1', 'footprint'),
  panel('orderbook-1', 'orderbook'),
  panel('tape-1', 'tape'),
  panel('chart-1', 'chart'),
  panel('liquidity-1', 'liquidity'),
  panel('alerts-1', 'alerts'),
]

const futuresFlowLayout: Layout = [
  // Row 1 — 足迹 + 盘口 + 逐笔 + K线
  { i: 'ct-footprint-1', x: 0, y: 0, w: 5, h: 16 },
  { i: 'ct-orderbook-1', x: 5, y: 0, w: 3, h: 16 },
  { i: 'ct-tape-1', x: 8, y: 0, w: 2, h: 16 },
  { i: 'ct-chart-1', x: 10, y: 0, w: 2, h: 16 },
  // Row 2 — 流动性 + 告警
  { i: 'ct-liquidity-1', x: 0, y: 16, w: 8, h: 14 },
  { i: 'ct-alerts-1', x: 8, y: 16, w: 4, h: 14 },
]

/* ---------- 4. 回测实验室 ---------- */

const backtestLabPanels: PanelInstance[] = [
  panel('backtest-1', 'backtest'),
  panel('portanalytics-1', 'portanalytics'),
  panel('stresstest-1', 'stresstest'),
  panel('correlation-1', 'correlation'),
  panel('vbtstats-1', 'vbtstats'),
  panel('vbtsweep-1', 'vbtsweep'),
  panel('vbtmonthly-1', 'vbtmonthly'),
  panel('vbtmaemfe-1', 'vbtmaemfe'),
  panel('journal-1', 'journal'),
  panel('evidence-1', 'evidence'),
]

const backtestLabLayout: Layout = [
  { i: 'ct-vbtstats-1', x: 0, y: 0, w: 6, h: 16 },
  { i: 'ct-vbtsweep-1', x: 6, y: 0, w: 6, h: 16 },
  { i: 'ct-vbtmonthly-1', x: 0, y: 16, w: 7, h: 10 },
  { i: 'ct-vbtmaemfe-1', x: 7, y: 16, w: 5, h: 10 },
  { i: 'ct-backtest-1', x: 0, y: 26, w: 7, h: 14 },
  { i: 'ct-portanalytics-1', x: 7, y: 26, w: 5, h: 14 },
  { i: 'ct-journal-1', x: 0, y: 40, w: 8, h: 14 },
  { i: 'ct-stresstest-1', x: 8, y: 40, w: 4, h: 14 },
  { i: 'ct-correlation-1', x: 0, y: 54, w: 6, h: 12 },
  { i: 'ct-evidence-1', x: 6, y: 54, w: 4, h: 8 },
]

/* ---------- 5. 研究桌 ---------- */

const researchDeskPanels: PanelInstance[] = [
  panel('screener-1', 'screener'),
  panel('viz-1', 'viz'),
  panel('rotation-1', 'rotation'),
  panel('events-1', 'events'),
  panel('intel-1', 'intel'),
  panel('correlation-1', 'correlation'),
  panel('web-1', 'web'),
]

const researchDeskLayout: Layout = [
  { i: 'ct-screener-1', x: 0, y: 0, w: 4, h: 12 },
  { i: 'ct-viz-1', x: 4, y: 0, w: 5, h: 12 },
  { i: 'ct-rotation-1', x: 9, y: 0, w: 3, h: 12 },
  { i: 'ct-events-1', x: 0, y: 12, w: 4, h: 12 },
  { i: 'ct-intel-1', x: 4, y: 12, w: 4, h: 12 },
  { i: 'ct-correlation-1', x: 8, y: 12, w: 4, h: 12 },
  { i: 'ct-web-1', x: 0, y: 24, w: 12, h: 12 },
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
  // 订单流场景预设（issue #10 P0.5 §3）：定义在 orderflowPresets.ts，
  // 归并进同一个模板数组消费——"新建工作区"菜单与既有 5 套模板一视同仁，不留两套体系。
  ...ORDERFLOW_WORKSPACE_PRESETS,
]
