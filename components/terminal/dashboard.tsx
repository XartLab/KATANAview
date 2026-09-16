'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import RGL, { type Layout, type LayoutItem } from 'react-grid-layout/legacy'
import { PANEL_META, type PanelContext, type PanelInstance, type PanelType } from './panel-registry'
import { PanelContainer } from './panel-container'
import type { ContainerState } from './panel-container-state'
import { defaultGroupQuotes, type GroupQuoteMap } from './link-groups'
import type {
  WorkspaceTemplateFamilyId,
  WorkspaceTemplateFilters,
  WorkspaceTemplateTheme,
} from '@/lib/workspace-templates'
import {
  addInstanceAsTab,
  closeInstance,
  moveInstanceToContainer,
  setActiveTab,
  splitInstanceToNewContainer,
  updateInstanceConfig,
  type TransitionableWorkspace,
} from './workspace-transitions'

// 面板清单（PanelSpec）注册表（./panel-registry）已接管 PanelType union / PANEL_META / COMMAND_PANELS /
// 渲染查找 / 39 个面板 import——本文件不再手工接线，只消费注册表。
// 其余消费方（terminal.tsx / panel-toggle-menu.tsx / command-bar.tsx）改为直接从 './panel-registry' 取，
// 不再经本文件转手。

const GridLayout = RGL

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

// v2 默认工作区：每个面板各自占一个单 tab 容器（issue #6 前的状态等价形态）。
// 容器 id 沿用 `ct-${type}-1` 命名，与旧版 `${type}-1` 面板 id 一一对应，方便 diff 审阅。
export const DEFAULT_PANELS: PanelInstance[] = [
  { id: 'watchlist-1', type: 'watchlist', containerId: 'ct-watchlist-1', group: 'A', config: {} },
  { id: 'chart-1', type: 'tvterminal', containerId: 'ct-chart-1', group: 'A', config: {} },
  { id: 'orderbook-1', type: 'orderbook', containerId: 'ct-orderbook-1', group: 'A', config: {} },
  { id: 'tape-1', type: 'tape', containerId: 'ct-tape-1', group: 'A', config: {} },
  { id: 'orderflowchart-1', type: 'orderflowchart', containerId: 'ct-orderflowchart-1', group: 'A', config: {} },
  { id: 'liquidity-1', type: 'liquidity', containerId: 'ct-liquidity-1', group: 'A', config: {} },
  { id: 'ai-1', type: 'ai', containerId: 'ct-ai-1', group: 'A', config: {} },
  { id: 'screener-1', type: 'screener', containerId: 'ct-screener-1', group: 'A', config: {} },
  { id: 'heatmap-1', type: 'heatmap', containerId: 'ct-heatmap-1', group: 'A', config: {} },
  { id: 'news-1', type: 'news', containerId: 'ct-news-1', group: 'A', config: {} },
  { id: 'options-1', type: 'options', containerId: 'ct-options-1', group: 'A', config: {} },
  { id: 'order-1', type: 'order', containerId: 'ct-order-1', group: 'A', config: {} },
  { id: 'prediction-1', type: 'prediction', containerId: 'ct-prediction-1', group: 'A', config: {} },
  { id: 'alerts-1', type: 'alerts', containerId: 'ct-alerts-1', group: 'A', config: {} },
]

export const DEFAULT_CONTAINERS: ContainerState[] = DEFAULT_PANELS.map((p) => ({
  id: p.containerId,
  memberIds: [p.id],
  activeId: p.id,
}))

// 默认四组品种表（issue #7）：新工作区四组统一钉在默认标的上，terminal.tsx 挂载时会用真实
// selectedQuote 覆盖一次（见 hydration effect），这里只是类型完整性意义上的占位初值。
export const DEFAULT_GROUP_QUOTES: GroupQuoteMap = defaultGroupQuotes('AAPL')

export const DEFAULT_LAYOUT: Layout = [
  // Row 1 — 主交易工作区：K线 + DOM + TAPE，避免四个核心面板同时被压窄
  { i: 'ct-chart-1', x: 0, y: 0, w: 6, h: 18 },
  { i: 'ct-orderbook-1', x: 6, y: 0, w: 3, h: 18 },
  { i: 'ct-tape-1', x: 9, y: 0, w: 3, h: 18 },
  // Row 2 — 标的上下文 + 订单流图 + AI（订单流图 18 行：主图 + 底部 STATISTIC 行）
  { i: 'ct-watchlist-1', x: 0, y: 18, w: 3, h: 18 },
  { i: 'ct-orderflowchart-1', x: 3, y: 18, w: 6, h: 18 },
  { i: 'ct-ai-1', x: 9, y: 18, w: 3, h: 18 },
  // Row 3 — 深度/筛选
  { i: 'ct-liquidity-1', x: 0, y: 36, w: 6, h: 14 },
  { i: 'ct-screener-1', x: 6, y: 36, w: 6, h: 14 },
  // Row 4 — 概览
  { i: 'ct-heatmap-1', x: 0, y: 50, w: 4, h: 9 },
  { i: 'ct-news-1', x: 4, y: 50, w: 4, h: 9 },
  { i: 'ct-options-1', x: 8, y: 50, w: 4, h: 9 },
  // Row 5 — 交易/预测/告警
  { i: 'ct-order-1', x: 0, y: 59, w: 4, h: 10 },
  { i: 'ct-prediction-1', x: 4, y: 59, w: 4, h: 10 },
  { i: 'ct-alerts-1', x: 8, y: 59, w: 4, h: 10 },
]

// 工作区：一个 = 一份独立的面板集合 + 布局，可在顶部 tab 间切换（参考 ATAS）
// v2 存档形状：layout（RGL，键 = containerId）+ containers（tab 栈）+ panels（PanelInstance，含 containerId/group/config）
export type Workspace = {
  id: string
  name: string
  panels: PanelInstance[]
  containers: ContainerState[]
  layout: Layout
  /** 创建来源；手工创建或旧存档可不绑定模板。 */
  templateId?: string
  templateFamily?: WorkspaceTemplateFamilyId
  /** 每个工作区独立持有主题与模板筛选条件，随工作区存档恢复。 */
  theme: WorkspaceTemplateTheme
  filters: WorkspaceTemplateFilters
  /** 市场宇宙：决定自选股面板 / 命令行代码搜索可见的标的范围；旧存档无此字段时按 'all' 处理 */
  universe?: import('@/lib/market-data').MarketUniverse
  /** 显式绑定的 MarketCase id（见 lib/market-case.ts）；旧存档 undefined 时由 MarketCaseRibbon 按选中标的兜底推导 */
  caseId?: string
  /** 联动组（A/B/C/D）当前品种表（issue #7）；旧存档缺此字段时按 terminal.tsx 水合逻辑用
   *  当前选中标的补齐四组，语义上等价于"迁移前所有面板本就同看一个全局标的"。 */
  groupQuotes?: GroupQuoteMap
}

export function Dashboard({
  ctx,
  panels,
  containers,
  setWorkspace,
  layout,
  onLayoutChange,
  onChangeGroup,
  onSetGroupQuote,
  onPinSymbol,
}: {
  ctx: PanelContext
  panels: PanelInstance[]
  containers: ContainerState[]
  setWorkspace: (updater: (prev: TransitionableWorkspace) => TransitionableWorkspace) => void
  layout: Layout
  onLayoutChange: (layout: Layout) => void
  /** 面板头部组色点点击换组（issue #7） */
  onChangeGroup: (instanceId: string, nextGroup: PanelInstance['group']) => void
  /** 面板头部品种点击换品种：面板属于 A/B/C/D 组时，广播给整组 */
  onSetGroupQuote: (group: 'A' | 'B' | 'C' | 'D', symbol: string) => void
  /** 面板头部品种点击换品种：面板独立（group:null）时，只钉自己 */
  onPinSymbol: (instanceId: string, symbol: string) => void
}) {
  // react-grid-layout 依赖真实 DOM 宽度测量，SSR 阶段无法渲染，挂载后再显示
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  )
  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const sync = () => setIsMobile(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  const [viewportWidth, setViewportWidth] = useState(0)
  useEffect(() => {
    const sync = () => setViewportWidth(window.innerWidth)
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

  const layoutWithMeta = useMemo<Layout>(() => {
    return containers.map((c) => {
      const activeInstance =
        panels.find((p) => p.id === c.activeId) ?? panels.find((p) => c.memberIds.includes(p.id))
      const meta = activeInstance ? PANEL_META[activeInstance.type] : { w: 4, h: 12, minW: 3, minH: 6 }
      const existing = layout.find((l: LayoutItem) => l.i === c.id)
      const base: LayoutItem = existing ?? { i: c.id, x: 0, y: Infinity, w: meta.w, h: meta.h }
      return { ...base, minW: meta.minW, minH: meta.minH }
    })
  }, [containers, panels, layout])

  const mobileLayout = useMemo(() => {
    const mobilePriority = [
      'ct-chart-1',
      'ct-orderbook-1',
      'ct-tape-1',
      'ct-watchlist-1',
      'ct-orderflowchart-1',
      'ct-ai-1',
      'ct-liquidity-1',
      'ct-screener-1',
      'ct-heatmap-1',
      'ct-news-1',
      'ct-options-1',
      'ct-order-1',
      'ct-prediction-1',
      'ct-alerts-1',
    ]
    const priority = new Map(mobilePriority.map((id, index) => [id, index]))
    return [...layoutWithMeta]
      .sort((a, b) => (priority.get(a.i) ?? Number.MAX_SAFE_INTEGER) - (priority.get(b.i) ?? Number.MAX_SAFE_INTEGER))
      .map((item, index) => ({
        ...item,
        x: 0,
        y: index * 16,
        w: 1,
        h: Math.min(16, Math.max(10, item.h)),
      }))
  }, [layoutWithMeta])

  const renderedLayout = isMobile ? mobileLayout : layoutWithMeta

  function closeTab(instanceId: string) {
    setWorkspace((prev) => closeInstance(prev, instanceId))
  }
  function setActiveTabFor(containerId: string, instanceId: string) {
    setWorkspace((prev) => setActiveTab(prev, containerId, instanceId))
  }
  function addTabTo(containerId: string, type: PanelType) {
    setWorkspace((prev) => addInstanceAsTab(prev, type, containerId).workspace)
  }
  function moveTab(instanceId: string, targetContainerId: string) {
    setWorkspace((prev) => moveInstanceToContainer(prev, instanceId, targetContainerId))
  }
  function splitTab(instanceId: string) {
    setWorkspace((prev) => splitInstanceToNewContainer(prev, instanceId))
  }
  function changeConfig(instanceId: string, config: Record<string, unknown>) {
    setWorkspace((prev) => updateInstanceConfig(prev, instanceId, config))
  }

  if (!mounted) {
    return (
      <div className="dashboard-loading md-typescale-body-medium" aria-hidden="true">
        正在加载工作区…
      </div>
    )
  }

  if (containers.length === 0) {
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
      width={viewportWidth || 1}
      className={`dashboard-grid${isMobile ? ' is-mobile' : ''}`}
      layout={renderedLayout}
      cols={isMobile ? 1 : 12}
      // workspace-baseline/v2 seam grid（DESIGN.md「Workspace visual baseline is versioned」）：
      // 无外缘 gutter，格间共用 1px 缝；纵向节距仍是 34px（33px 行体 + 1px 缝），
      // 与 v1 的 26+8 等价，因此持久化的 x/y/w/h 不发生语义漂移。
      rowHeight={isMobile ? 24 : 33}
      margin={isMobile ? [0, 12] : [1, 1]}
      containerPadding={isMobile ? [12, 12] : [0, 0]}
      draggableHandle=".panel-drag-handle"
      draggableCancel=".no-drag"
      isDraggable={!isMobile}
      isResizable={!isMobile}
      onLayoutChange={(next: Layout) => {
        if (!isMobile) onLayoutChange(next)
      }}
      compactType="vertical"
      resizeHandles={['se']}
    >
      {containers.map((c) => {
        const memberInstances = c.memberIds
          .map((id) => panels.find((p) => p.id === id))
          .filter((p): p is PanelInstance => p != null)
        return (
          <div key={c.id} className="grid-panel">
            <PanelContainer
              container={c}
              instances={memberInstances}
              allContainers={containers}
              allPanels={panels}
              ctx={ctx}
              onSetActiveTab={setActiveTabFor}
              onCloseTab={closeTab}
              onAddTab={addTabTo}
              onMoveTab={moveTab}
              onSplitTab={splitTab}
              onConfigChange={changeConfig}
              onChangeGroup={onChangeGroup}
              onSetGroupQuote={onSetGroupQuote}
              onPinSymbol={onPinSymbol}
            />
          </div>
        )
      })}
    </GridLayout>
  )
}
