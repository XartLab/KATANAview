'use client'

import { useEffect, useMemo, useState } from 'react'
import RGL, { WidthProvider, type Layout, type LayoutItem } from 'react-grid-layout/legacy'
import { ErrorBoundary } from '@/components/error-boundary'
import {
  PANEL_META,
  renderPanel,
  type PanelContext,
  type PanelInstance,
} from './panel-registry'

// 面板清单（PanelSpec）注册表（./panel-registry）已接管 PanelType union / PANEL_META / COMMAND_PANELS /
// 渲染查找 / 39 个面板 import——本文件不再手工接线，只消费注册表。
// 其余消费方（terminal.tsx / panel-toggle-menu.tsx / command-bar.tsx）改为直接从 './panel-registry' 取，
// 不再经本文件转手。

const GridLayout = WidthProvider(RGL)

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
