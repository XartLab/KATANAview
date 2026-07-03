'use client'

import { useEffect, useMemo, useState } from 'react'
import RGL, { WidthProvider, type Layout, type LayoutItem } from 'react-grid-layout/legacy'
import type { IndexQuote, NewsItem, Quote } from '@/lib/market-data'
import type { PredictionMarket } from '@/lib/terminal-data'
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

export type PanelInstance = { id: string; type: PanelType }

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
  { label: string; icon: string; w: number; h: number; minW: number; minH: number }
> = {
  watchlist: { label: '自选股', icon: 'format_list_bulleted', w: 3, h: 13, minW: 2, minH: 6 },
  chart: { label: 'K线图表', icon: 'candlestick_chart', w: 6, h: 13, minW: 3, minH: 8 },
  orderbook: { label: '盘口深度 DOM', icon: 'reorder', w: 3, h: 16, minW: 2, minH: 10 },
  tape: { label: '逐笔成交 TAPE', icon: 'receipt_long', w: 2, h: 16, minW: 2, minH: 8 },
  footprint: { label: '足迹图 FOOTPRINT', icon: 'grid_on', w: 5, h: 16, minW: 4, minH: 10 },
  liquidity: { label: '流动性热力图', icon: 'gradient', w: 5, h: 14, minW: 3, minH: 8 },
  news: { label: '资讯', icon: 'newspaper', w: 4, h: 9, minW: 2, minH: 6 },
  screener: { label: '筛选器', icon: 'filter_alt', w: 4, h: 9, minW: 3, minH: 6 },
  options: { label: '期权链', icon: 'account_tree', w: 5, h: 10, minW: 4, minH: 6 },
  ai: { label: 'AI 分析', icon: 'neurology', w: 3, h: 13, minW: 3, minH: 8 },
  prediction: { label: '预测市场', icon: 'casino', w: 3, h: 10, minW: 3, minH: 6 },
  order: { label: '交易/持仓', icon: 'swap_horiz', w: 4, h: 10, minW: 3, minH: 8 },
  alerts: { label: '告警', icon: 'notifications_active', w: 6, h: 7, minW: 3, minH: 4 },
  heatmap: { label: '热力图', icon: 'grid_view', w: 4, h: 9, minW: 3, minH: 6 },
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

const DEFAULT_LAYOUT: Layout = [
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

const LS_PANELS = 'terminal-panels-v2'
const LS_LAYOUT = 'terminal-layout-v2'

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
    default:
      return null
  }
}

export function Dashboard({
  ctx,
  panels,
  setPanels,
}: {
  ctx: PanelContext
  panels: PanelInstance[]
  setPanels: (updater: (prev: PanelInstance[]) => PanelInstance[]) => void
}) {
  const [mounted, setMounted] = useState(false)
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT)

  // 客户端挂载后再读取本地存储，避免 SSR 水合不一致
  useEffect(() => {
    try {
      const savedLayout = localStorage.getItem(LS_LAYOUT)
      if (savedLayout) setLayout(JSON.parse(savedLayout))
    } catch {
      /* ignore */
    }
    setMounted(true)
  }, [])

  // 持久化布局
  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(LS_LAYOUT, JSON.stringify(layout))
    } catch {
      /* ignore */
    }
  }, [layout, mounted])

  // 持久化面板列表
  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(LS_PANELS, JSON.stringify(panels))
    } catch {
      /* ignore */
    }
  }, [panels, mounted])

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
    setPanels((prev) => prev.filter((p) => p.id !== id))
    setLayout((prev) => prev.filter((l) => l.i !== id))
  }

  if (!mounted) {
    return (
      <div className="dashboard-loading md-typescale-body-medium" aria-hidden="true">
        正在加载工作区…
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
      onLayoutChange={(l: Layout) => setLayout(l)}
      compactType="vertical"
      resizeHandles={['se']}
    >
      {panels.map((p) => (
        <div key={p.id} className="grid-panel">
          {renderPanel(p, ctx, () => removePanel(p.id))}
        </div>
      ))}
    </GridLayout>
  )
}
