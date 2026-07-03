'use client'

import { useEffect, useMemo, useState } from 'react'
import RGL, { WidthProvider, type Layout, type LayoutItem } from 'react-grid-layout/legacy'
import type { IndexQuote, NewsItem, Quote } from '@/lib/market-data'
import type { PredictionMarket } from '@/lib/terminal-data'
import { ErrorBoundary } from '@/components/error-boundary'
import { Watchlist } from './watchlist'
import { PriceChart } from './price-chart'
import { NewsFeed } from './news-feed'
import { ScreenerPanel } from './panels/screener'
import { OptionChainPanel } from './panels/option-chain'
import { AiAnalysisPanel } from './panels/ai-analysis'
import { PredictionMarketsPanel } from './panels/prediction-markets'
import { OrderTicketPanel } from './panels/order-ticket'
import { AlertsPanel } from './panels/alerts'
import { HeatmapPanel } from './panels/heatmap'
import { OrderBookPanel } from './panels/order-book'
import { TapePanel } from './panels/tape'
import { FootprintPanel } from './panels/footprint'
import { LiquidityHeatmapPanel } from './panels/liquidity-heatmap'
import { TvTerminalPanel } from './panels/tv-terminal'
import { BacktestPanel } from './panels/backtest'
import { VizGalleryPanel } from './panels/viz-gallery'
import { FinancialsPanel } from './panels/financials'
import { FundamentalMetricsPanel } from './panels/fundamental-metrics'
import { ShareholdingPanel } from './panels/shareholding'
import { DividendsPanel } from './panels/dividends'
import { SentimentPanel } from './panels/sentiment'
import { EventCalendarPanel } from './panels/event-calendar'
import { SectorRotationPanel } from './panels/sector-rotation'
import { OptionsAnalyticsPanel } from './panels/options-analytics'
import { PortfolioAnalyticsPanel } from './panels/portfolio-analytics'
import { CorrelationPanel } from './panels/correlation'
import { StressTestPanel } from './panels/stress-test'
import { IntelTimelinePanel } from './panels/intel-timeline'
import { FxMonitorPanel } from './panels/fx-monitor'
import { JournalPanel } from './panels/journal'
import { WebEmbedPanel } from './panels/web-embed'
import { VbtTearsheetPanel } from './panels/vbt-tearsheet'
import { VbtSweepPanel } from './panels/vbt-sweep'
import { VbtMonthlyPanel } from './panels/vbt-monthly'
import { VbtMaeMfePanel } from './panels/vbt-maemfe'
import { EvidenceCompactPanel } from './panels/evidence-compact'
// 并行 agent 负责的订单流摘要面板：文件可能在开发过程中才出现，导入保留原样，由集成方 gate 最终构建。
import { FlowSummaryPanel } from './panels/flow-summary'
import { OrderflowChartPanel } from './panels/orderflow-chart'

const GridLayout = WidthProvider(RGL)

export type PanelType =
  | 'watchlist'
  | 'chart'
  | 'orderbook'
  | 'tape'
  | 'footprint'
  | 'liquidity'
  | 'news'
  | 'screener'
  | 'options'
  | 'ai'
  | 'prediction'
  | 'order'
  | 'alerts'
  | 'heatmap'
  | 'tvterminal'
  | 'backtest'
  | 'viz'
  | 'financials'
  | 'fundmetrics'
  | 'shareholding'
  | 'dividends'
  | 'sentiment'
  | 'events'
  | 'rotation'
  | 'optanalytics'
  | 'portanalytics'
  | 'correlation'
  | 'stresstest'
  | 'intel'
  | 'fx'
  | 'journal'
  | 'web'
  | 'vbtstats'
  | 'vbtsweep'
  | 'vbtmonthly'
  | 'vbtmaemfe'
  | 'evidence'
  | 'flowsummary'
  | 'orderflowchart'

export type PanelInstance = { id: string; type: PanelType }

// 面板数据通路：'HOT' 主时钟驱动 kd-feed 订阅 / 'SLOW' 请求式查询 / 'HYBRID' worker-job 混合 / 'AUDIT' 审计只读
export type PanelLane = {
  tier: 'HOT' | 'SLOW' | 'HYBRID' | 'AUDIT'
  transport: 'kd-feed' | 'query' | 'worker-job' | 'local'
  mode: 'FIXTURE' | 'LIVE' | 'PARTIAL' | 'STALE'
}

type PanelContext = {
  quotes: Quote[]
  indices: IndexQuote[]
  news: NewsItem[]
  predictions: PredictionMarket[]
  selectedQuote: Quote
  onSelect: (s: string) => void
}

export const PANEL_META: Record<
  PanelType,
  { label: string; icon: string; w: number; h: number; minW: number; minH: number; lane: PanelLane }
> = {
  watchlist: { label: '自选股', icon: 'format_list_bulleted', w: 3, h: 13, minW: 2, minH: 6, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  chart: { label: 'K线图表', icon: 'candlestick_chart', w: 6, h: 13, minW: 3, minH: 8, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  orderbook: { label: '盘口深度 DOM', icon: 'reorder', w: 3, h: 16, minW: 2, minH: 10, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  tape: { label: '逐笔成交 TAPE', icon: 'receipt_long', w: 2, h: 16, minW: 2, minH: 8, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  footprint: { label: '足迹图 FOOTPRINT', icon: 'grid_on', w: 5, h: 16, minW: 4, minH: 10, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  liquidity: { label: '流动性热力图', icon: 'gradient', w: 5, h: 14, minW: 3, minH: 8, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  news: { label: '资讯', icon: 'newspaper', w: 4, h: 9, minW: 2, minH: 6, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  screener: { label: '筛选器', icon: 'filter_alt', w: 4, h: 9, minW: 3, minH: 6, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  options: { label: '期权链', icon: 'account_tree', w: 5, h: 10, minW: 4, minH: 6, lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' } },
  ai: { label: 'AI 分析', icon: 'neurology', w: 3, h: 13, minW: 3, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  prediction: { label: '预测市场', icon: 'casino', w: 3, h: 10, minW: 3, minH: 6, lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' } },
  order: { label: '交易/持仓', icon: 'swap_horiz', w: 4, h: 10, minW: 3, minH: 8, lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' } },
  alerts: { label: '告警', icon: 'notifications_active', w: 6, h: 7, minW: 3, minH: 4, lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' } },
  heatmap: { label: '热力图', icon: 'grid_view', w: 4, h: 9, minW: 3, minH: 6, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  tvterminal: { label: 'TV终端', icon: 'monitoring', w: 8, h: 14, minW: 6, minH: 10, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  backtest: { label: '策略回测', icon: 'query_stats', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  viz: { label: '图表库', icon: 'bar_chart', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  financials: { label: '财务报表', icon: 'account_balance', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  fundmetrics: { label: '基本面', icon: 'analytics', w: 4, h: 10, minW: 3, minH: 7, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  shareholding: { label: '股东结构', icon: 'pie_chart', w: 4, h: 10, minW: 3, minH: 7, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  dividends: { label: '股息', icon: 'payments', w: 4, h: 10, minW: 3, minH: 7, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  sentiment: { label: '市场情绪', icon: 'sentiment_satisfied', w: 4, h: 10, minW: 3, minH: 7, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  events: { label: '财经日历', icon: 'calendar_month', w: 4, h: 12, minW: 3, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  rotation: { label: '板块轮动', icon: 'scatter_plot', w: 5, h: 11, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  optanalytics: { label: '期权分析', icon: 'finance', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  portanalytics: { label: '组合分析', icon: 'donut_large', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  correlation: { label: '相关性', icon: 'grid_4x4', w: 5, h: 10, minW: 4, minH: 7, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  stresstest: { label: '压力测试', icon: 'warning', w: 5, h: 10, minW: 4, minH: 7, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  intel: { label: '情报时间线', icon: 'history_toggle_off', w: 4, h: 12, minW: 3, minH: 8, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  fx: { label: '外汇监控', icon: 'currency_exchange', w: 5, h: 10, minW: 4, minH: 7, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  journal: { label: '交易日志', icon: 'fact_check', w: 8, h: 14, minW: 6, minH: 10, lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' } },
  web: { label: '网页', icon: 'public', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'SLOW', transport: 'local', mode: 'LIVE' } },
  vbtstats: { label: '回测统计', icon: 'insights', w: 6, h: 14, minW: 4, minH: 10, lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' } },
  vbtsweep: { label: '参数扫描', icon: 'view_module', w: 6, h: 12, minW: 4, minH: 8, lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' } },
  vbtmonthly: { label: '月度收益', icon: 'calendar_view_month', w: 6, h: 10, minW: 4, minH: 7, lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' } },
  vbtmaemfe: { label: 'MAE/MFE', icon: 'scatter_plot', w: 5, h: 10, minW: 4, minH: 7, lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' } },
  evidence: { label: 'Run Evidence', icon: 'verified', w: 4, h: 8, minW: 3, minH: 5, lane: { tier: 'AUDIT', transport: 'local', mode: 'FIXTURE' } },
  flowsummary: { label: '订单流摘要', icon: 'insights', w: 12, h: 3, minW: 6, minH: 2, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
  orderflowchart: { label: '订单流图', icon: 'blur_linear', w: 8, h: 16, minW: 5, minH: 10, lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' } },
}

// 命令 → 面板类型（供命令行 & 命令面板搜索共用）
export const COMMAND_PANELS: Record<string, PanelType> = {
  WL: 'watchlist',
  GP: 'chart',
  CHART: 'chart',
  OB: 'orderbook',
  DOM: 'orderbook',
  DEPTH: 'orderbook',
  TAPE: 'tape',
  TS: 'tape',
  TIME: 'tape',
  FP: 'footprint',
  FOOT: 'footprint',
  FLOW: 'footprint',
  NEWS: 'news',
  SCR: 'screener',
  OPT: 'options',
  OMON: 'options',
  AI: 'ai',
  PM: 'prediction',
  TRADE: 'order',
  PORT: 'order',
  ALRT: 'alerts',
  HMAP: 'heatmap',
  LHM: 'liquidity',
  LHMAP: 'liquidity',
  BOOKMAP: 'liquidity',
  TT: 'tvterminal',
  BT: 'backtest',
  VIZ: 'viz',
  FIN: 'financials',
  RATIO: 'fundmetrics',
  HOLD: 'shareholding',
  DIV: 'dividends',
  SENT: 'sentiment',
  CAL: 'events',
  RRG: 'rotation',
  OPTA: 'optanalytics',
  PORTA: 'portanalytics',
  CORR: 'correlation',
  STRESS: 'stresstest',
  INTEL: 'intel',
  FX: 'fx',
  JRNL: 'journal',
  STAT: 'journal',
  WEB: 'web',
  VBT: 'vbtstats',
  SWEEP: 'vbtsweep',
  MRET: 'vbtmonthly',
  MAE: 'vbtmaemfe',
  EVID: 'evidence',
  OFS: 'flowsummary',
  OFC: 'orderflowchart',
}

/* ---------- GO Bar 动词命令语法（bt / review run / news / risk / theme / help） ---------- */

const STRATEGY_ALIAS: Record<string, { id: string; label: string }> = {
  RSI: { id: 'rsi_reversion', label: 'RSI 反转' },
  MA: { id: 'ma_cross', label: '双均线' },
  '均线': { id: 'ma_cross', label: '双均线' },
  BB: { id: 'bbands_breakout', label: '布林突破' },
  BOLL: { id: 'bbands_breakout', label: '布林突破' },
}

export type CommandPlan =
  | {
      kind: 'bt'
      symbol: string
      strategyId: string
      strategyLabel: string
      steps: string[]
      summary: string
    }
  | { kind: 'review'; runId: string; steps: string[]; summary: string }
  | { kind: 'news'; symbol: string; steps: string[]; summary: string }
  | { kind: 'risk'; steps: string[]; summary: string }
  | { kind: 'theme'; steps: string[]; summary: string }

// 输入原文（未大写化，保留空格）解析为动词命令计划；返回 null 表示不是动词命令（走既有 bare symbol / 面板码逻辑）
export function parseGoCommand(raw: string): CommandPlan | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parts = trimmed.split(/\s+/)
  const verb = parts[0].toUpperCase()

  if (verb === 'BT' && parts.length >= 3) {
    const aliasKey = parts[1].toUpperCase()
    const alias = STRATEGY_ALIAS[aliasKey] ?? STRATEGY_ALIAS[parts[1]]
    const symbol = parts[2].toUpperCase()
    if (!alias) return null
    return {
      kind: 'bt',
      symbol,
      strategyId: alias.id,
      strategyLabel: alias.label,
      steps: ['打开 Lab · Strategy Builder Board', `Symbol: ${symbol}`, `Strategy: ${alias.label}`, 'Panels: 回测配置 · 资金曲线 · Run Evidence'],
      summary: `bt ${parts[1]} ${symbol} → Lab · ${alias.label} · ${symbol}`,
    }
  }

  if (verb === 'REVIEW' && parts[1]?.toUpperCase() === 'RUN' && parts[2]) {
    const runId = parts[2]
    return {
      kind: 'review',
      runId,
      steps: ['打开 Lab · Strategy Builder Board', `Run: ${runId}`, 'Panels: 资金曲线 · Run Evidence（聚焦证据）'],
      summary: `review run ${runId} → Lab · Evidence 聚焦`,
    }
  }

  if (verb === 'NEWS' && parts[1]) {
    const symbol = parts[1].toUpperCase()
    return {
      kind: 'news',
      symbol,
      steps: [`Symbol: ${symbol}`, '打开面板: 资讯 NEWS'],
      summary: `news ${symbol} → 选中标的并打开资讯面板`,
    }
  }

  if (verb === 'RISK') {
    return {
      kind: 'risk',
      steps: ['打开面板: 压力测试 STRESS'],
      summary: 'risk → 打开压力测试面板',
    }
  }

  if (verb === 'THEME') {
    return {
      kind: 'theme',
      steps: ['切换主题选择器'],
      summary: 'theme → 切换主题',
    }
  }

  return null
}

export const DEFAULT_PANELS: PanelInstance[] = [
  { id: 'watchlist-1', type: 'watchlist' },
  { id: 'chart-1', type: 'chart' },
  { id: 'orderbook-1', type: 'orderbook' },
  { id: 'tape-1', type: 'tape' },
  { id: 'footprint-1', type: 'footprint' },
  { id: 'liquidity-1', type: 'liquidity' },
  { id: 'ai-1', type: 'ai' },
  { id: 'screener-1', type: 'screener' },
  { id: 'heatmap-1', type: 'heatmap' },
  { id: 'news-1', type: 'news' },
  { id: 'options-1', type: 'options' },
  { id: 'order-1', type: 'order' },
  { id: 'prediction-1', type: 'prediction' },
  { id: 'alerts-1', type: 'alerts' },
]

export const DEFAULT_LAYOUT: Layout = [
  // Row 1 — 行情工作区 (12 cols)
  { i: 'watchlist-1', x: 0, y: 0, w: 3, h: 16 },
  { i: 'chart-1', x: 3, y: 0, w: 4, h: 16 },
  { i: 'orderbook-1', x: 7, y: 0, w: 3, h: 16 },
  { i: 'tape-1', x: 10, y: 0, w: 2, h: 16 },
  // Row 2 — 订单流 (12 cols)
  { i: 'footprint-1', x: 0, y: 16, w: 7, h: 15 },
  { i: 'ai-1', x: 7, y: 16, w: 5, h: 15 },
  // Row 3 — 深度/筛选 (12 cols)
  { i: 'liquidity-1', x: 0, y: 31, w: 7, h: 14 },
  { i: 'screener-1', x: 7, y: 31, w: 5, h: 14 },
  // Row 4 — 概览 (12 cols)
  { i: 'heatmap-1', x: 0, y: 45, w: 4, h: 9 },
  { i: 'news-1', x: 4, y: 45, w: 4, h: 9 },
  { i: 'options-1', x: 8, y: 45, w: 4, h: 10 },
  // Row 5 — 交易/预测/告警 (12 cols)
  { i: 'order-1', x: 0, y: 55, w: 4, h: 10 },
  { i: 'prediction-1', x: 4, y: 55, w: 4, h: 10 },
  { i: 'alerts-1', x: 8, y: 55, w: 4, h: 10 },
]

// 工作区：一个 = 一份独立的面板集合 + 布局，可在顶部 tab 间切换（参考 ATAS）
export type Workspace = {
  id: string
  name: string
  panels: PanelInstance[]
  layout: Layout
  /** 市场宇宙：决定自选股面板 / 命令行代码搜索可见的标的范围；旧存档无此字段时按 'all' 处理 */
  universe?: import('@/lib/market-data').MarketUniverse
  /** 显式绑定的 MarketCase id（见 lib/market-case.ts）；旧存档 undefined 时由 MarketCaseRibbon 按选中标的兜底推导 */
  caseId?: string
}

function renderPanel(
  panel: PanelInstance,
  ctx: PanelContext,
  onClose: () => void,
) {
  switch (panel.type) {
    case 'watchlist':
      return (
        <Watchlist
          quotes={ctx.quotes}
          selected={ctx.selectedQuote.symbol}
          onSelect={ctx.onSelect}
          onClose={onClose}
        />
      )
    case 'chart':
      return <PriceChart quote={ctx.selectedQuote} onClose={onClose} />
    case 'orderbook':
      return <OrderBookPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'tape':
      return <TapePanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'footprint':
      return <FootprintPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'liquidity':
      return <LiquidityHeatmapPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'news':
      return <NewsFeed news={ctx.news} onClose={onClose} />
    case 'screener':
      return (
        <ScreenerPanel quotes={ctx.quotes} onSelect={ctx.onSelect} onClose={onClose} />
      )
    case 'options':
      return <OptionChainPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'ai':
      return <AiAnalysisPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'prediction':
      return <PredictionMarketsPanel markets={ctx.predictions} onClose={onClose} />
    case 'order':
      return (
        <OrderTicketPanel
          quote={ctx.selectedQuote}
          quotes={ctx.quotes}
          onClose={onClose}
        />
      )
    case 'alerts':
      return <AlertsPanel onClose={onClose} />
    case 'heatmap':
      return <HeatmapPanel onSelect={ctx.onSelect} onClose={onClose} />
    case 'tvterminal':
      return <TvTerminalPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'backtest':
      return <BacktestPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'viz':
      return <VizGalleryPanel onClose={onClose} />
    case 'financials':
      return <FinancialsPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'fundmetrics':
      return <FundamentalMetricsPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'shareholding':
      return <ShareholdingPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'dividends':
      return <DividendsPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'sentiment':
      return <SentimentPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'events':
      return <EventCalendarPanel onClose={onClose} />
    case 'rotation':
      return <SectorRotationPanel onClose={onClose} />
    case 'optanalytics':
      return <OptionsAnalyticsPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'portanalytics':
      return <PortfolioAnalyticsPanel onClose={onClose} />
    case 'correlation':
      return <CorrelationPanel onClose={onClose} />
    case 'stresstest':
      return <StressTestPanel onClose={onClose} />
    case 'intel':
      return <IntelTimelinePanel onClose={onClose} />
    case 'fx':
      return <FxMonitorPanel onClose={onClose} />
    case 'journal':
      return <JournalPanel onClose={onClose} />
    case 'web':
      return <WebEmbedPanel onClose={onClose} />
    case 'vbtstats':
      return <VbtTearsheetPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'vbtsweep':
      return <VbtSweepPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'vbtmonthly':
      return <VbtMonthlyPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'vbtmaemfe':
      return <VbtMaeMfePanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'evidence':
      return <EvidenceCompactPanel onClose={onClose} />
    case 'flowsummary':
      return <FlowSummaryPanel quote={ctx.selectedQuote} onClose={onClose} />
    case 'orderflowchart':
      return <OrderflowChartPanel quote={ctx.selectedQuote} onClose={onClose} />
    default:
      return null
  }
}

export function Dashboard({
  ctx,
  panels,
  setPanels,
  layout,
  onLayoutChange,
}: {
  ctx: PanelContext
  panels: PanelInstance[]
  setPanels: (updater: (prev: PanelInstance[]) => PanelInstance[]) => void
  layout: Layout
  onLayoutChange: (layout: Layout) => void
}) {
  // react-grid-layout 依赖真实 DOM 宽度测量，SSR 阶段无法渲染，挂载后再显示
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const layoutWithMeta = useMemo<Layout>(() => {
    return panels.map((p) => {
      const meta = PANEL_META[p.type]
      const existing = layout.find((l) => l.i === p.id)
      const base: LayoutItem =
        existing ?? { i: p.id, x: 0, y: Infinity, w: meta.w, h: meta.h }
      return { ...base, minW: meta.minW, minH: meta.minH }
    })
  }, [panels, layout])

  function removePanel(id: string) {
    // 只从可见列表移除，layout 位置保留——下次同 id 面板重新显示时自动复用原位置
    setPanels((prev) => prev.filter((p) => p.id !== id))
  }

  if (!mounted) {
    return (
      <div className="dashboard-loading md-typescale-body-medium" aria-hidden="true">
        正在加载工作区…
      </div>
    )
  }

  if (panels.length === 0) {
    return (
      <div className="ws-empty" role="status">
        <md-icon className="ws-empty-icon" aria-hidden="true">
          dashboard_customize
        </md-icon>
        <div className="ws-empty-title md-typescale-title-medium">添加所需的组件</div>
        <div className="ws-empty-body md-typescale-body-medium">
          要开始，请添加适当的组件。
        </div>
        <div className="ws-empty-hint md-typescale-body-small">
          用顶部「面板」菜单或命令行添加（输入 HELP 查看命令）
        </div>
      </div>
    )
  }

  return (
    <GridLayout
      className="dashboard-grid"
      layout={layoutWithMeta}
      cols={12}
      rowHeight={26}
      margin={[8, 8]}
      containerPadding={[8, 8]}
      draggableHandle=".panel-drag-handle"
      draggableCancel=".no-drag"
      onLayoutChange={(l: Layout) => onLayoutChange(l)}
      compactType="vertical"
      resizeHandles={['se']}
    >
      {panels.map((p) => {
        const lane = PANEL_META[p.type].lane
        return (
          <div key={p.id} className="grid-panel">
            <ErrorBoundary label={PANEL_META[p.type].label}>
              {renderPanel(p, ctx, () => removePanel(p.id))}
            </ErrorBoundary>
            <span className="kd-lane-badge num" aria-hidden="true">
              {lane.tier} · {lane.transport} · {lane.mode}
            </span>
          </div>
        )
      })}
    </GridLayout>
  )
}
