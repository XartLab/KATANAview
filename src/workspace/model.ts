// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_SYMBOL_LENGTH, symbolFits } from '@katanaview/market/formula'
import { isPageKey } from '../analysis/user-page'
import { embedZoomText, readEmbedZoom } from '../analysis/web-page'
import { decodeReplaySave, type ReplaySave } from '../connections/sources/replay'
import { isPanelKind, type MarketScope, type PanelKind } from '../panels/catalog'
import { isBoard } from '../panels/kit/whiteboard-model'
import { emptyConfig, isAgentMark, isLayer, MAX_DRAWINGS_BYTES, switchBookGrouping } from '../panels/kit/config'
import type { Drawing } from '@katanaview/chart'
import { drawingScopeIds } from '../panels/kit/drawing/drawing-scope'
import type { DrawingSync, PanelConfig, PanelInstance, SyncFlag } from '../panels/kit/types'
import { autoNamed, decodeAutoName, derivedNamed, type AutoName } from '../panels/kit/workspace-auto-name'
import { comparePairOf, withoutComparePair } from '../panels/kit/compare-link'
import { LINK_GROUPS, type LinkGroup } from '../ui/Led'
import {
  addSplitLeaf,
  createMarketHomeTree,
  createPresetTree,
  isLayoutPreset,
  mergeSplitLeaf,
  paneNeighbour,
  presetCount,
  removeSplitLeaf,
  replaceSplitLeaf,
  replaceSplitRatio,
  splitLeaves,
  swapSplitLeaves,
  type LayoutPresetId,
  type PaneDirection,
  type SplitNode,
} from './pane/split-tree'
import { DROP_ZONES, zoneFits, type DropZone } from './pane/pane-drop'
import { accountPane, restoreAccountPanes } from './account-pane'
import { compactConfig, layerSources, restoreScripts, scriptSources, type Sources } from './script-archive'

// 工作区结构照 ATAS X：顶层 Tab（工作区）→ 分割格子 → 格子内 Tab 组 → 面板实例。纯函数，状态不可变。

export const WORKSPACE_STORAGE_KEY = 'katana.console.workspace.v1'
export const MAX_WORKSPACES = 8
/**
 * 一个工作区最多几格：多股对比（复盘吧 Z97 最多 10 只同屏，#3005）每只日 K + 分时两格，10 只是 20 格（推导：10 × 2）。
 * 原来是 16（四乘四的格子，#706 的排列预设最多 9 图）。
 */
export const MAX_PANES = 20
export const MAX_WIDGETS_PER_PANE = 8
const MAX_PINNED = 6
const MAX_CONFIG_BYTES = 100_000

export type PaneId = string
export type DockSide = DropZone
export type WorkspacePane = { id: PaneId; widgets: PanelInstance[]; activeWidgetIndex: number }
export type WorkspaceLayout = {
  panes: WorkspacePane[]
  tree: SplitNode
  focusedPaneId: PaneId
  maximizedPaneId: PaneId | null
}
/** 联动组内除品种以外还同步什么（OpenMarket 的 Sync 五项；品种总是同步）。 */
export type SyncFlags = Record<SyncFlag, boolean>
// 板块与交易日默认开：它们只给同组的复盘看板用，放进同一个联动组就是要它们一起换（周期照 OpenMarket 默认关）。
export const DEFAULT_SYNC: SyncFlags = {
  interval: false,
  sector: true,
  tradeDate: true,
  crosshair: false,
  time: false,
}
export type ConsoleWorkspace = {
  id: string
  /** 名字。有 autoName 时它只是创建时那种语言的兜底文字，界面上显示的是 workspaceName(workspace)。 */
  name: string
  /** 自动起的名字的标记（#1506）：没改过名时显示时按当前语言再翻；用户改名就去掉。 */
  autoName?: AutoName
  market: MarketScope
  layout: WorkspaceLayout
  pinned: PanelKind[]
  sync: SyncFlags
  /** 画图同步方式（#694）；不写是 off。 */
  drawingSync?: Exclude<DrawingSync, 'off'>
  /** 试穿中、画图暂不出这个工作区（drawingScopeIds）。只在内存里：存档里的是试穿前那份。 */
  drawingsHeld?: true
  openedAt?: number
  /** 收藏（#726）：收藏的工作区在「工作区管理」里排前面，也列在「.」快捷菜单里；不写是没收藏。 */
  favorite?: true
  /** 存着的行情回放会话（退出回放时存下，可以继续；跟着工作区走，#251）。 */
  replay?: ReplaySave
  /** 这个工作区的布局从哪来（#2278「恢复默认布局」按它恢复）；不写是不知道（空白新建、旧存档），那就没有默认可恢复。 */
  origin?: WorkspaceOrigin
}
/**
 * 工作区布局的来源：首屏的默认工作区、某份内置工作区模板（templates.ts 的 id），或某份我的模板（个人偏好里 workspaceTemplates 的 id，#2279）。
 * myTemplate 是后加的一种，旧存档里没有，照常读。
 */
export type WorkspaceOrigin =
  | { kind: 'default' }
  | { kind: 'template'; template: string }
  | { kind: 'myTemplate'; template: string }
/**
 * 存档版本。2：品种 id 全面换成「代码.场所」（600519.XSHG、BTCUSDT-PERP.BINANCE，决策记录 0044、0047，#1638）；
 * 版本对不上的存档（含旧的 1）读到直接当没有，不迁移（AGENTS.md：不保留兼容层）。
 */
export const WORKSPACE_VERSION = 2
export type WorkspaceState = {
  version: typeof WORKSPACE_VERSION
  activeWorkspaceId: string
  workspaces: ConsoleWorkspace[]
}
export type StoragePort = Pick<Storage, 'getItem' | 'setItem'>

const MARKETS: readonly MarketScope[] = ['all', 'cn', 'crypto', 'us_futures', 'etf', 'forex', 'commodity', 'global']
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
const validName = (name: string) => name.trim().length >= 1 && name.trim().length <= 64

export function emptyLayout(): WorkspaceLayout {
  return {
    panes: [
      { id: 'p1', widgets: [], activeWidgetIndex: -1 },
      { id: 'p2', widgets: [], activeWidgetIndex: -1 },
    ],
    tree: createPresetTree('2-cols', ['p1', 'p2'])!,
    focusedPaneId: 'p1',
    maximizedPaneId: null,
  }
}

/**
 * 首屏默认工作区（新用户第一次打开、存档坏了重来时用）：以行情为主，没连交易账户也有东西可看（决策记录 2026-10-30，推翻 #492）。
 * 左边图表（约 62%）；右上自选；右中品种详情（#1730）；右下市场深度和账户，默认停在市场深度。
 * 五个面板同在联动组 A，品种都是空的：没有连接时不放样本品种（决策记录 0009）。
 * 初次启动另套首屏模板；恢复默认来源的工作区时直接使用本布局。
 */
export function defaultLayout(): WorkspaceLayout {
  const widget = (kind: PanelKind): PanelInstance => ({
    id: crypto.randomUUID(),
    kind,
    symbol: null,
    group: 'A',
    config: emptyConfig(),
  })
  return {
    panes: [
      { id: 'p1', widgets: [widget('chart')], activeWidgetIndex: 0 },
      { id: 'p2', widgets: [widget('watchlist')], activeWidgetIndex: 0 },
      { id: 'p3', widgets: [widget('symbolDetails')], activeWidgetIndex: 0 },
      {
        id: 'p4',
        widgets: [widget('dom'), widget('accounts')],
        activeWidgetIndex: 0,
      },
    ],
    tree: createMarketHomeTree(['p1', 'p2', 'p3', 'p4']),
    focusedPaneId: 'p1',
    maximizedPaneId: null,
  }
}

const initialWorkspace = (layout: WorkspaceLayout, origin?: WorkspaceOrigin): WorkspaceState => ({
  version: WORKSPACE_VERSION,
  activeWorkspaceId: 'tab-1',
  workspaces: [
    {
      id: 'tab-1',
      ...autoNamed({ kind: 'tab', n: 1 }),
      market: 'all',
      layout,
      pinned: [],
      sync: { ...DEFAULT_SYNC },
      openedAt: Date.now(),
      ...(origin ? { origin } : {}),
    },
  ],
})

export const initialWorkspaceState = (): WorkspaceState => initialWorkspace(defaultLayout(), { kind: 'default' })
/** 两个空格子的工作区：测试和「新标签」用，不是首屏。 */
export const emptyWorkspaceState = (): WorkspaceState => initialWorkspace(emptyLayout())

/**
 * 最近用过的在前：当前的（activeWorkspaceId）最前，其余按上次打开的时刻（openedAt）新的在前。
 * 「直接打开应用该进哪个」（store 的 freeWorkspaceId）与开屏页的工作区列表（#1351）用这同一个口径。
 */
export const recentWorkspaces = (state: Pick<WorkspaceState, 'activeWorkspaceId' | 'workspaces'>): ConsoleWorkspace[] =>
  [...state.workspaces].sort(
    (a, b) =>
      Number(b.id === state.activeWorkspaceId) - Number(a.id === state.activeWorkspaceId) ||
      (b.openedAt ?? 0) - (a.openedAt ?? 0),
  )

export function activeWorkspace(state: WorkspaceState): ConsoleWorkspace {
  return state.workspaces.find((item) => item.id === state.activeWorkspaceId) ?? state.workspaces[0]
}

function updateWorkspace(
  state: WorkspaceState,
  workspaceId: string,
  change: (workspace: ConsoleWorkspace) => ConsoleWorkspace,
): WorkspaceState {
  let changed = false
  const workspaces = state.workspaces.map((workspace) => {
    if (workspace.id !== workspaceId) return workspace
    const next = change(workspace)
    if (next !== workspace) changed = true
    return next
  })
  return changed ? { ...state, workspaces } : state
}

function updateLayout(
  state: WorkspaceState,
  workspaceId: string,
  change: (layout: WorkspaceLayout) => WorkspaceLayout,
): WorkspaceState {
  return updateWorkspace(state, workspaceId, (workspace) => {
    const layout = change(workspace.layout)
    return layout === workspace.layout ? workspace : { ...workspace, layout }
  })
}

const copyLayout = (layout: WorkspaceLayout): WorkspaceLayout => structuredClone(layout)
const freshWidget = (widget: PanelInstance): PanelInstance => ({ ...structuredClone(widget), id: crypto.randomUUID() })
/** 只复制一张图（克隆、在新标签页中打开）：副本不带「同一只的两张」的配对，原两张照旧成对。 */
const loneCopy = (widget: PanelInstance): PanelInstance => withoutComparePair(freshWidget(widget))
/** 布局的一份拷贝，面板换新 id（克隆、导入、按我的模板恢复默认布局用）：旧 id 会跟原来的面板撞上，改一个就改了两个。 */
export function freshLayout(layout: WorkspaceLayout): WorkspaceLayout {
  const copy = copyLayout(layout)
  copy.panes = copy.panes.map((pane) => ({ ...pane, widgets: pane.widgets.map(freshWidget) }))
  return copy
}

/**
 * 同一工作区同一联动组的面板看同一个品种（组里只有主面板画品种框，#2357 决定 1）。这次才回到或放进组里的面板带着旧品种时跟组走
 * （撤销关闭、恢复布局、导入、挪工作区、套模板、读存档都走这一处，#2365 审查）。组里原来就在的面板说了算；整组都是新的
 * （读存档、建工作区）时，图表的品种优先。previous 是 null 表示刚读进来。
 */
export function alignGroupSymbols(previous: WorkspaceState | null, next: WorkspaceState): WorkspaceState {
  let changed = false
  const workspaces = next.workspaces.map((workspace) => {
    const before = previous?.workspaces.find((item) => item.id === workspace.id)
    if (before && before.layout.panes === workspace.layout.panes) return workspace
    const known = new Set(before?.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.id)))
    const widgets = workspace.layout.panes.flatMap((pane) => pane.widgets)
    const moved = new Map<string, PanelInstance>()
    for (const group of LINK_GROUPS) {
      const members = widgets.filter((widget) => widget.group === group)
      const residents = members.filter((widget) => known.has(widget.id))
      const source = residents.length > 0 ? residents : members
      const leader =
        source.find((widget) => widget.kind === 'chart' && widget.symbol !== null) ??
        source.find((widget) => widget.symbol !== null)
      for (const widget of members) {
        if (residents.includes(widget)) continue
        const aligned = changeWidgetSymbol(widget, leader?.symbol ?? null)
        if (aligned !== widget) moved.set(widget.id, aligned)
      }
    }
    if (moved.size === 0) return workspace
    changed = true
    const panes = workspace.layout.panes.map((pane) => ({
      ...pane,
      widgets: pane.widgets.map((widget) => moved.get(widget.id) ?? widget),
    }))
    return { ...workspace, layout: { ...workspace.layout, panes } }
  })
  return changed ? { ...next, workspaces } : next
}

/**
 * 给这次新放进工作区的面板记先后（PanelInstance.placed，#2357 决定 1：没有图表时组里最先放进来的当主面板；格子次序说明不了先后）。
 * 只记新面板：整个工作区都是新的（建工作区、套模板、复制）时保留原样。带着没人占的号回来的（撤销关闭）沿用原号；
 * 克隆带来的号跟原面板撞上，重新记。
 */
export function stampPlacement(previous: WorkspaceState, next: WorkspaceState): WorkspaceState {
  let changed = false
  const workspaces = next.workspaces.map((workspace) => {
    const before = previous.workspaces.find((item) => item.id === workspace.id)
    if (!before || before.layout.panes === workspace.layout.panes) return workspace
    const known = new Set(before.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.id)))
    const widgets = workspace.layout.panes.flatMap((pane) => pane.widgets)
    if (widgets.every((widget) => known.has(widget.id))) return workspace
    const numbers = widgets.flatMap((widget) => widget.placed ?? [])
    const taken = new Set(widgets.flatMap((widget) => (known.has(widget.id) ? (widget.placed ?? []) : [])))
    let last = Math.max(0, ...numbers)
    const stamp = (widget: PanelInstance): PanelInstance => {
      if (known.has(widget.id)) return widget
      const placed = widget.placed !== undefined && !taken.has(widget.placed) ? widget.placed : ++last
      taken.add(placed)
      return placed === widget.placed ? widget : { ...widget, placed }
    }
    changed = true
    const panes = workspace.layout.panes.map((pane) => ({ ...pane, widgets: pane.widgets.map(stamp) }))
    return { ...workspace, layout: { ...workspace.layout, panes } }
  })
  return changed ? { ...next, workspaces } : next
}

// ---- 顶层 Tab ----

export function addWorkspace(state: WorkspaceState, id: string): WorkspaceState {
  if (!validId(id) || state.workspaces.some((item) => item.id === id) || state.workspaces.length >= MAX_WORKSPACES)
    return state
  const market = activeWorkspace(state).market
  const workspace: ConsoleWorkspace = {
    id,
    ...autoNamed({ kind: 'tab', n: state.workspaces.length + 1 }),
    market,
    layout: emptyLayout(),
    pinned: [],
    sync: { ...DEFAULT_SYNC },
    openedAt: Date.now(),
  }
  return { ...state, activeWorkspaceId: id, workspaces: [...state.workspaces, workspace] }
}

export function selectWorkspace(state: WorkspaceState, id: string): WorkspaceState {
  if (state.activeWorkspaceId === id || !state.workspaces.some((item) => item.id === id)) return state
  const openedAt = Date.now()
  return {
    ...state,
    activeWorkspaceId: id,
    workspaces: state.workspaces.map((item) => (item.id === id ? { ...item, openedAt } : item)),
  }
}

export function renameWorkspace(state: WorkspaceState, id: string, name: string): WorkspaceState {
  if (!validName(name)) return state
  return updateWorkspace(state, id, (workspace) => {
    // 自动名的工作区「改成」它现在显示的名字，也算用户写下了这个名字。
    if (workspace.name === name.trim() && !workspace.autoName) return workspace
    const { autoName: _auto, ...rest } = workspace
    return { ...rest, name: name.trim() }
  })
}

export function toggleWorkspaceFavorite(state: WorkspaceState, id: string): WorkspaceState {
  return updateWorkspace(state, id, (workspace) => {
    const { favorite: _was, ...rest } = workspace
    return workspace.favorite ? rest : { ...rest, favorite: true }
  })
}

export function setWorkspaceMarket(state: WorkspaceState, id: string, market: MarketScope): WorkspaceState {
  if (!MARKETS.includes(market)) return state
  return updateWorkspace(state, id, (workspace) => (workspace.market === market ? workspace : { ...workspace, market }))
}

export function duplicateWorkspace(state: WorkspaceState, id: string, sourceId: string): WorkspaceState {
  const source = state.workspaces.find((item) => item.id === sourceId)
  if (
    !source ||
    !validId(id) ||
    state.workspaces.some((item) => item.id === id) ||
    state.workspaces.length >= MAX_WORKSPACES
  )
    return state
  const layout = freshLayout(source.layout)
  const { autoName: _inherited, favorite: _starred, ...rest } = source
  const copy: ConsoleWorkspace = {
    ...rest,
    id,
    ...derivedNamed('copy', source),
    layout,
    pinned: [...source.pinned],
    sync: { ...source.sync },
    openedAt: Date.now(),
  }
  return { ...state, activeWorkspaceId: id, workspaces: [...state.workspaces, copy] }
}

/** 导入的面板跟克隆一样换新 id：从这份存档导出再导入时，旧 id 会跟原来的面板撞上，改一个就改了两个。 */
export function importWorkspace(state: WorkspaceState, id: string, source: ConsoleWorkspace): WorkspaceState {
  if (!validId(id) || state.workspaces.some((item) => item.id === id) || state.workspaces.length >= MAX_WORKSPACES)
    return state
  const layout = freshLayout(source.layout)
  const { autoName: _inherited, favorite: _starred, ...rest } = structuredClone(source)
  const imported: ConsoleWorkspace = {
    ...rest,
    id,
    ...derivedNamed('import', source),
    layout,
    openedAt: Date.now(),
  }
  return { ...state, activeWorkspaceId: id, workspaces: [...state.workspaces, imported] }
}

export function closeWorkspace(state: WorkspaceState, id: string): WorkspaceState {
  const index = state.workspaces.findIndex((item) => item.id === id)
  if (index < 0 || state.workspaces.length === 1) return state
  const workspaces = state.workspaces.filter((item) => item.id !== id)
  const activeWorkspaceId =
    state.activeWorkspaceId === id ? workspaces[Math.min(index, workspaces.length - 1)].id : state.activeWorkspaceId
  return { ...state, activeWorkspaceId, workspaces }
}

/**
 * 撤销删除（#724「我的」的「已删除 · 撤销」）：把刚删掉的工作区原样（同一个 id、名字、面板）放回第 index 位，不切过去。
 * 已经有同 id 的、满了的不放。
 */
export function restoreWorkspace(state: WorkspaceState, workspace: ConsoleWorkspace, index: number): WorkspaceState {
  if (
    !validId(workspace.id) ||
    state.workspaces.some((item) => item.id === workspace.id) ||
    state.workspaces.length >= MAX_WORKSPACES
  )
    return state
  const workspaces = [...state.workspaces]
  workspaces.splice(Math.max(0, Math.min(index, workspaces.length)), 0, structuredClone(workspace))
  return { ...state, workspaces }
}

export function reorderWorkspaces(state: WorkspaceState, sourceId: string, targetId: string): WorkspaceState {
  const from = state.workspaces.findIndex((item) => item.id === sourceId)
  const to = state.workspaces.findIndex((item) => item.id === targetId)
  if (from < 0 || to < 0 || from === to) return state
  const workspaces = [...state.workspaces]
  workspaces.splice(to, 0, workspaces.splice(from, 1)[0])
  return { ...state, workspaces }
}

export function setSyncFlag(
  state: WorkspaceState,
  workspaceId: string,
  flag: keyof SyncFlags,
  value: boolean,
): WorkspaceState {
  return updateWorkspace(state, workspaceId, (workspace) =>
    workspace.sync[flag] === value ? workspace : { ...workspace, sync: { ...workspace.sync, [flag]: value } },
  )
}

/** 工作区的画图同步方式（不写是 off）。 */
export const drawingSyncOf = (workspace: ConsoleWorkspace): DrawingSync => workspace.drawingSync ?? 'off'

/** 画图共用的范围：layout 是这个工作区，global 是所有开了全局同步的工作区；off 是空（只有自己）。 */
function drawingScope(state: WorkspaceState, workspace: ConsoleWorkspace): Set<string> {
  return drawingScopeIds(state.workspaces, workspace.id)
}

/** 一张图上画图存档的上限。做成对象只为测试能调小，好扫超限的情形。 */
export const drawingsLimit = { bytes: MAX_DRAWINGS_BYTES }

function withSymbolDrawings(widget: PanelInstance, symbol: string, drawings: readonly Drawing[]): PanelInstance | null {
  const rest = Object.fromEntries(Object.entries(widget.drawings ?? {}).filter(([key]) => key !== symbol))
  const next = drawings.length ? { ...rest, [symbol]: drawings } : rest
  if (JSON.stringify(next).length > drawingsLimit.bytes) return null
  const { drawings: _old, ...base } = widget
  return Object.keys(next).length ? { ...base, drawings: next } : base
}

/** 范围内的图表面板（画图只存在图表上）。 */
function chartsIn(state: WorkspaceState, scope: Set<string>): PanelInstance[] {
  return state.workspaces
    .filter((workspace) => scope.has(workspace.id))
    .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
    .filter((widget) => widget.kind === 'chart')
}

/** targets 里每张图的这个品种换成 drawings；哪张存不下就整个不改，返回 null。 */
function writeTo(
  state: WorkspaceState,
  targets: ReadonlySet<string>,
  symbol: string,
  drawings: readonly Drawing[],
): WorkspaceState | null {
  let overflow = false
  const next = mapWidgets(state, null, (widget) => {
    if (!targets.has(widget.id)) return widget
    const changed = withSymbolDrawings(widget, symbol, drawings)
    if (!changed) overflow = true
    return changed ?? widget
  })
  return overflow ? null : next
}

/**
 * 存下一张图上某个品种的全部画图（图上画了、改了、删了时）。开着同步时范围内每张图的这个品种都换成同一份（照 TradingView 的
 * Sync drawings：同品种的图看到同一批画图，不管它们眼下开着哪个品种）。哪张图存不下（超出大小）就整个不改，返回 null。
 */
export function writeDrawings(
  state: WorkspaceState,
  widgetId: string,
  symbol: string,
  drawings: readonly Drawing[],
): WorkspaceState | null {
  const found = findWidget(state, widgetId)
  if (!found) return state
  const scope = drawingScope(state, found.workspace)
  return writeTo(state, new Set([widgetId, ...chartsIn(state, scope).map((widget) => widget.id)]), symbol, drawings)
}

/** 只换这个工作区的画图同步方式，画图不动。 */
function withSyncMode(state: WorkspaceState, workspaceId: string, mode: DrawingSync): WorkspaceState {
  return updateWorkspace(state, workspaceId, (workspace) => {
    const { drawingSync: _old, ...rest } = workspace
    return mode === 'off' ? rest : { ...rest, drawingSync: mode }
  })
}

/** 给试穿中的工作区挂上或摘掉「画图暂不出去」。 */
export function holdDrawings(state: WorkspaceState, workspaceId: string, held: boolean): WorkspaceState {
  return updateWorkspace(state, workspaceId, (workspace) => {
    if (Boolean(workspace.drawingsHeld) === held) return workspace
    const { drawingsHeld: _old, ...rest } = workspace
    return held ? { ...rest, drawingsHeld: true } : rest
  })
}

/** 试穿里对一条线做的一步：画、挪是它的新样子，删是 null。只记当时处于全局同步里做的。 */
export interface DrawingOp {
  symbol: string
  id: string
  drawing: Drawing | null
}

/** 一张图的画图从 had 换成 now，是哪几步。 */
export function drawingOps(symbol: string, had: readonly Drawing[], now: readonly Drawing[]): DrawingOp[] {
  const old = new Map(had.map((drawing) => [drawing.id, JSON.stringify(drawing)]))
  const kept = new Set(now.map((drawing) => drawing.id))
  return [
    ...had.filter((drawing) => !kept.has(drawing.id)).map((drawing) => ({ symbol, id: drawing.id, drawing: null })),
    ...now
      .filter((drawing) => old.get(drawing.id) !== JSON.stringify(drawing))
      .map((drawing) => ({ symbol, id: drawing.id, drawing })),
  ]
}

/** 一个品种的线上依次重放步骤（按 id 增、改、删）。 */
function replay(list: readonly Drawing[], symbol: string, ops: readonly DrawingOp[]): Drawing[] {
  const lines = new Map(list.map((drawing) => [drawing.id, drawing]))
  for (const op of ops) {
    if (op.symbol !== symbol) continue
    if (op.drawing) lines.set(op.id, op.drawing)
    else lines.delete(op.id)
  }
  return [...lines.values()]
}

/** 结算的结果。合不下和不用改分开：合不下时调用方得让相关工作区退出同步，不能照旧留在全局同步里。 */
export type DrawingSettlement =
  | { kind: 'none' }
  | { kind: 'settled'; state: WorkspaceState; changed: string[] }
  | { kind: 'overflow' }
  | { kind: 'lost' }

/** 接受试穿时要知道的：试穿的工作区，和试穿期间别的窗口、别的工作区对全局同步线做过、到过这边的改动。 */
export interface TrialLines {
  workspaceId: string
  arrived: readonly DrawingOp[]
}

const lineKey = (op: { symbol: string; id: string }) => `${op.symbol} ${op.id}`

/** 别处到过的改动里步骤没动过的那些：同一条线步骤也动过的，以步骤为准。 */
function arrivedOnly(ops: readonly DrawingOp[], trial: TrialLines): DrawingOp[] {
  const acted = new Set(ops.map(lineKey))
  return trial.arrived.filter((op) => !acted.has(lineKey(op)))
}

/** 步骤与别处到过的改动里，最后落在「删掉」上的线。 */
function deletedLines(ops: readonly DrawingOp[], trial?: TrialLines): Set<string> {
  const last = new Map([...(trial ? arrivedOnly(ops, trial) : []), ...ops].map((op) => [lineKey(op), op.drawing]))
  return new Set([...last].filter(([, drawing]) => !drawing).map(([key]) => key))
}

/**
 * 换上结果之前的核对：眼下各图上的线（含试穿的工作区）加步骤新增的、去掉明确删掉的（步骤删的、别处在试穿
 * 期间删的），有没有哪条一张图都不剩。人自己关掉的图不在眼下各图里，上面的线不算丢。
 */
export function losesDrawings(
  before: WorkspaceState,
  after: WorkspaceState,
  ops: readonly DrawingOp[] = [],
  trial?: TrialLines,
): boolean {
  const keys = (state: WorkspaceState) =>
    new Set(
      chartsIn(state, new Set(state.workspaces.map((w) => w.id))).flatMap((widget) =>
        Object.entries(widget.drawings ?? {}).flatMap(([symbol, list]) => list.map((d) => `${symbol} ${d.id}`)),
      ),
    )
  const expected = keys(before)
  for (const op of ops) if (op.drawing) expected.add(lineKey(op))
  for (const key of deletedLines(ops, trial)) expected.delete(key)
  const left = keys(after)
  return [...expected].some((key) => !left.has(key))
}

/**
 * 接受时试穿的工作区自己的图：眼下试穿里的线就是结果，只补上别处在试穿期间到过的新增、挪动、删除（步骤动过
 * 的线除外）。放不下返回 null。
 */
export function writeTrialDrawings(
  state: WorkspaceState,
  trial: TrialLines,
  ops: readonly DrawingOp[],
): WorkspaceState | null {
  const arrived = arrivedOnly(ops, trial)
  let next = state
  for (const widget of chartsIn(state, new Set([trial.workspaceId])))
    for (const symbol of new Set(arrived.map((op) => op.symbol))) {
      const had = widget.drawings?.[symbol] ?? []
      const now = replay(had, symbol, arrived)
      if (JSON.stringify(now) === JSON.stringify(had)) continue
      const written = writeTo(next, new Set([widget.id]), symbol, now)
      if (!written) return null
      next = written
    }
  return next
}

/**
 * 试穿收尾（接受、还原、切走、试穿里恢复或导入）时结算全局同步的图，全有或全无：
 * 1. 接受时试穿的工作区取 writeTrialDrawings，别处各图在自己当下的线上重放步骤。
 * 2. 全部图互相补上别的图有、自己没有的线，只补不删，删掉的 id 不补回；同一个 id 坐标不同的各留各的。
 * 任何一张放不下就整个不要（overflow）；换上之前核对一遍（losesDrawings），丢线的也整个不要（lost）。
 * changed 是有图变了的品种。
 */
export function settleDrawings(
  state: WorkspaceState,
  ops: readonly DrawingOp[] = [],
  trial?: TrialLines,
): DrawingSettlement {
  const own = trial ? writeTrialDrawings(state, trial, ops) : state
  if (!own) return { kind: 'overflow' }
  const charts = () => chartsIn(own, new Set(own.workspaces.filter((w) => w.drawingSync === 'global').map((w) => w.id)))
  // 试穿工作区的图已经写好；别处的各自重放。
  const mine = new Set(trial ? chartsIn(own, new Set([trial.workspaceId])).map((widget) => widget.id) : [])
  const lines = charts().map((widget) => ({
    id: widget.id,
    had: widget.drawings ?? {},
    now: new Map<string, readonly Drawing[]>(),
  }))
  const symbols = new Set([...ops.map((op) => op.symbol), ...lines.flatMap((chart) => Object.keys(chart.had))])
  const deleted = deletedLines(ops, trial)
  for (const symbol of symbols) {
    const all = new Map<string, Drawing>()
    for (const chart of lines) {
      const had = chart.had[symbol] ?? []
      const now = mine.has(chart.id) ? had : replay(had, symbol, ops)
      chart.now.set(symbol, now)
      for (const drawing of now)
        if (!all.has(drawing.id) && !deleted.has(`${symbol} ${drawing.id}`)) all.set(drawing.id, drawing)
    }
    for (const chart of lines) {
      const now = chart.now.get(symbol)!
      const ids = new Set(now.map((drawing) => drawing.id))
      const missing = [...all.values()].filter((drawing) => !ids.has(drawing.id))
      if (missing.length) chart.now.set(symbol, [...now, ...missing])
    }
  }
  let next = own
  const changed = new Set<string>()
  for (const chart of lines)
    for (const [symbol, list] of chart.now) {
      if (JSON.stringify(list) === JSON.stringify(chart.had[symbol] ?? [])) continue
      const written = writeTo(next, new Set([chart.id]), symbol, list)
      if (!written) return { kind: 'overflow' }
      next = written
      changed.add(symbol)
    }
  if (losesDrawings(state, next, ops, trial)) return { kind: 'lost' }
  if (next === state) return { kind: 'none' }
  return { kind: 'settled', state: next, changed: [...changed] }
}

/** 别的全局同步工作区（不含 workspaceId）里的图。 */
export function globalChartsElsewhere(state: WorkspaceState, workspaceId: string) {
  const scope = state.workspaces.filter((w) => w.drawingSync === 'global' && w.id !== workspaceId)
  return chartsIn(state, new Set(scope.map((workspace) => workspace.id)))
}

/** 关掉这个工作区的画图同步（合不下时），画图原样留着。 */
export const stopDrawingSync = (state: WorkspaceState, workspaceId: string) => withSyncMode(state, workspaceId, 'off')

/**
 * 别的窗口在全局同步的图上画了（#694）：本窗口拥有的、开了全局同步的工作区里每张图的这个品种换成那一份。
 * 只改 owned 里的工作区，别的窗口的由它们自己改（决策记录 0028）。哪张图存不下就整个不改，返回 null。
 */
export function receiveGlobalDrawings(
  state: WorkspaceState,
  owned: ReadonlySet<string>,
  symbol: string,
  drawings: readonly Drawing[],
): WorkspaceState | null {
  const scope = new Set(
    state.workspaces
      // 试穿中的工作区不收（drawingsHeld）：接受时再取别处最新的。
      .filter((w) => owned.has(w.id) && w.drawingSync === 'global' && !w.drawingsHeld)
      .map((workspace) => workspace.id),
  )
  return writeTo(state, new Set(chartsIn(state, scope).map((widget) => widget.id)), symbol, drawings)
}

/** 参与校准的一张图：present 是上一刻就在同步范围里的，否则是这次才回来的；list 是它这个品种眼下的画图。 */
export interface SyncedList {
  id: string
  present: boolean
  list?: readonly Drawing[]
}

/**
 * 一个同步范围、一个品种，合出全部图共用的那一份。snapshot 是回来的图照着的那份布局里各图的画图（撤销重做才有）。
 * 按线的 id 逐条合并，结果与图的排列次序无关：
 * 1. 在场图有的 id 以在场图的版本为准。
 * 2. 只在回来的图里有的 id：共同旧版是快照里在场图的那一版，与它一样的副本是没改过的，在场图已经没有就是删掉了，不带回；
 *    与它不一样的是那张图自己改过的，保留。
 * 3. 剩下几版不一样时取拿着它的图最多的那一版（两张一致的改动不被一张旧副本盖掉）；张数相同取面板 id 最小的那张图上的。
 */
export function mergeSyncedDrawings(
  charts: readonly SyncedList[],
  snapshot: (id: string) => readonly Drawing[] | undefined,
): Drawing[] {
  const ordered = [...charts].sort((left, right) => (left.id < right.id ? -1 : 1))
  const merged = new Map<string, Drawing>()
  const old = new Set<string>()
  for (const chart of ordered) {
    if (!chart.present) continue
    for (const drawing of chart.list ?? []) if (!merged.has(drawing.id)) merged.set(drawing.id, drawing)
    for (const drawing of snapshot(chart.id) ?? []) old.add(JSON.stringify(drawing))
  }
  // id → 版本 → 这一版有几张回来的图拿着；两层都按面板 id 的次序插入。
  const versions = new Map<string, Map<string, { drawing: Drawing; holders: number }>>()
  for (const chart of ordered) {
    if (chart.present) continue
    for (const drawing of chart.list ?? []) {
      const version = JSON.stringify(drawing)
      if (merged.has(drawing.id) || old.has(version)) continue
      const found = versions.get(drawing.id) ?? new Map<string, { drawing: Drawing; holders: number }>()
      found.set(version, { drawing, holders: (found.get(version)?.holders ?? 0) + 1 })
      versions.set(drawing.id, found)
    }
  }
  for (const [id, found] of versions)
    merged.set(id, [...found.values()].reduce((best, next) => (next.holders > best.holders ? next : best)).drawing)
  return [...merged.values()]
}

/**
 * 有图这次才回到画图同步范围里（撤销关闭、撤销删除工作区、导入、挪工作区）时，整个范围重新对齐：它带的可能是旧快照，
 * 而画图是整份回写的（writeDrawings），各图不一致的话接着画就会盖掉别的图的线（#2365 复审）。每个品种合出一份
 * （mergeSyncedDrawings），写给范围里全部的图。
 *
 * 合起来哪张图存不下时不拒绝这次改动：画图各自原样留着，关掉回来的图所在工作区的画图同步（调用方据此提示）。
 */
export function alignSyncedDrawings(
  previous: WorkspaceState,
  next: WorkspaceState,
  snapshot?: WorkspaceLayout,
): WorkspaceState {
  const then = new Map((snapshot?.panes ?? []).flatMap((pane) => pane.widgets.map((widget) => [widget.id, widget])))
  const moved = new Map<string, PanelInstance>()
  let aligned = next
  for (const { id } of next.workspaces) {
    const workspace = aligned.workspaces.find((item) => item.id === id)!
    const scope = drawingScope(aligned, workspace)
    if (scope.size === 0) continue
    // 上一刻就在这个范围里、现在还在的图。
    const before = new Set(
      chartsIn(
        previous,
        new Set(previous.workspaces.filter((w) => w.drawingSync && scope.has(w.id)).map((w) => w.id)),
      ).map((widget) => widget.id),
    )
    const charts = chartsIn(aligned, scope)
    if (charts.every((chart) => before.has(chart.id))) continue
    const symbols = new Set(charts.flatMap((chart) => Object.keys(chart.drawings ?? {})))
    const shared = [...symbols].map((symbol) => {
      const lists = charts.map((chart) => ({
        id: chart.id,
        present: before.has(chart.id),
        list: chart.drawings?.[symbol],
      }))
      return [symbol, mergeSyncedDrawings(lists, (chartId) => then.get(chartId)?.drawings?.[symbol])] as const
    })
    const changed: PanelInstance[] = []
    let overflow = false
    for (const chart of charts) {
      const entries = new Map(Object.entries(chart.drawings ?? {}))
      for (const [symbol, list] of shared)
        if (list.length) entries.set(symbol, list)
        else entries.delete(symbol)
      const drawings = Object.fromEntries(entries)
      if (JSON.stringify(drawings) === JSON.stringify(chart.drawings ?? {})) continue
      if (JSON.stringify(drawings).length > drawingsLimit.bytes) overflow = true
      const { drawings: _old, ...base } = chart
      changed.push(entries.size ? { ...base, drawings } : base)
    }
    if (!overflow) {
      for (const chart of changed) moved.set(chart.id, chart)
      continue
    }
    const returned = new Set(charts.filter((chart) => !before.has(chart.id)).map((chart) => chart.id))
    aligned = {
      ...aligned,
      workspaces: aligned.workspaces.map((item) => {
        if (!item.layout.panes.some((pane) => pane.widgets.some((widget) => returned.has(widget.id)))) return item
        const { drawingSync: _off, ...rest } = item
        return rest
      }),
    }
  }
  return moved.size === 0 ? aligned : mapWidgets(aligned, null, (widget) => moved.get(widget.id) ?? widget)
}

/**
 * 换画图同步方式。开同步（layout / global）时，新范围里每个品种的画图按 id 合成一份（先出现的留下），再发给范围里每张图，
 * 这样打开同步不会丢画图；关掉同步时每张图留着自己那一份（不删，跟 TradingView 关全局同步会删掉别的布局里的不同，宁可多留）。
 * 合起来哪张图存不下就整个不改，返回 null。
 */
export function setDrawingSync(state: WorkspaceState, workspaceId: string, mode: DrawingSync): WorkspaceState | null {
  const switched = updateWorkspace(state, workspaceId, (workspace) => {
    if (drawingSyncOf(workspace) === mode) return workspace
    const { drawingSync: _old, ...rest } = workspace
    return mode === 'off' ? rest : { ...rest, drawingSync: mode }
  })
  if (switched === state || mode === 'off') return switched
  const workspace = switched.workspaces.find((item) => item.id === workspaceId)
  if (!workspace) return switched
  const charts = chartsIn(switched, drawingScope(switched, workspace))
  const merged = new Map<string, Drawing[]>()
  for (const widget of charts)
    for (const [symbol, list] of Object.entries(widget.drawings ?? {})) {
      const into = merged.get(symbol) ?? []
      for (const drawing of list) if (!into.some((item) => item.id === drawing.id)) into.push(drawing)
      merged.set(symbol, into)
    }
  // 写给范围里任一张图，writeDrawings 会发给范围里全部的图
  let next = switched
  for (const [symbol, list] of merged) {
    const written = writeDrawings(next, charts[0].id, symbol, list)
    if (!written) return null
    next = written
  }
  return next
}

export function togglePinned(state: WorkspaceState, workspaceId: string, kind: PanelKind): WorkspaceState {
  if (!isPanelKind(kind)) return state
  return updateWorkspace(state, workspaceId, (workspace) => {
    if (workspace.pinned.includes(kind))
      return { ...workspace, pinned: workspace.pinned.filter((item) => item !== kind) }
    return workspace.pinned.length >= MAX_PINNED ? workspace : { ...workspace, pinned: [...workspace.pinned, kind] }
  })
}

// ---- 格子与格子内 Tab 组 ----

export function focusPane(state: WorkspaceState, workspaceId: string, paneId: PaneId): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) =>
    layout.focusedPaneId === paneId || !layout.panes.some((pane) => pane.id === paneId)
      ? layout
      : { ...layout, focusedPaneId: paneId },
  )
}

export function addPaneWidget(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  widget: PanelInstance,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const pane = layout.panes.find((item) => item.id === paneId)
    if (!pane || pane.widgets.length >= MAX_WIDGETS_PER_PANE) return layout
    return {
      ...layout,
      focusedPaneId: paneId,
      panes: layout.panes.map((item) =>
        item.id === paneId
          ? { ...item, widgets: [...item.widgets, widget], activeWidgetIndex: item.widgets.length }
          : item,
      ),
    }
  })
}

/**
 * 新开的面板加进 paneId 那一格时的联动：跟那一格当前页签的联动组走，并取这个组眼下的品种（照 TradingView：同一布局里新开的面板跟着当前品种；
 * 照 ATAS：新窗口加进已有的联动组就跟组里的品种，Linked Windows）。那一格当前页签没在联动组里、或工作区里没有这个组，就不联动、品种为空（不画假数据）。
 * 组的品种以那个页签自己的为准；它没有品种时取同组里第一个有品种的面板。
 */
export function inheritedLink(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
): Pick<PanelInstance, 'group' | 'symbol'> {
  const none = { group: null, symbol: null }
  const layout = state.workspaces.find((item) => item.id === workspaceId)?.layout
  const pane = layout?.panes.find((item) => item.id === paneId)
  const active = pane?.widgets[pane.activeWidgetIndex]
  if (!layout || !active || active.group === null) return none
  const symbol =
    active.symbol ??
    layout.panes.flatMap((item) => item.widgets).find((item) => item.group === active.group && item.symbol !== null)
      ?.symbol ??
    null
  return { group: active.group, symbol }
}

/**
 * 把一个新面板放在某个格子右边（切开那一格，新格子只放它）；格子已经到上限时退一步，放进那一格当新标签。都放不下就原样返回。
 */
export function placeWidgetBeside(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  widget: PanelInstance,
  newPaneId: PaneId,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    if (!layout.panes.some((pane) => pane.id === paneId)) return layout
    if (layout.panes.length >= MAX_PANES || !validId(newPaneId) || layout.panes.some((pane) => pane.id === newPaneId)) {
      const pane = layout.panes.find((item) => item.id === paneId)!
      if (pane.widgets.length >= MAX_WIDGETS_PER_PANE) return layout
      return {
        ...layout,
        focusedPaneId: paneId,
        panes: layout.panes.map((item) =>
          item.id === paneId
            ? { ...item, widgets: [...item.widgets, widget], activeWidgetIndex: item.widgets.length }
            : item,
        ),
      }
    }
    return {
      ...layout,
      panes: [...layout.panes, { id: newPaneId, widgets: [widget], activeWidgetIndex: 0 }],
      tree: addSplitLeaf(layout.tree, newPaneId, paneId, 'row'),
      focusedPaneId: newPaneId,
      maximizedPaneId: null,
    }
  })
}

export function replacePaneWidget(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  widget: PanelInstance,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => ({
    ...layout,
    panes: layout.panes.map((pane) => {
      if (pane.id !== paneId) return pane
      if (!pane.widgets.length) return { ...pane, widgets: [widget], activeWidgetIndex: 0 }
      return { ...pane, widgets: pane.widgets.map((item, index) => (index === pane.activeWidgetIndex ? widget : item)) }
    }),
  }))
}

export function selectPaneWidget(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  index: number,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const pane = layout.panes.find((item) => item.id === paneId)
    if (
      !pane ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= pane.widgets.length ||
      (pane.activeWidgetIndex === index && layout.focusedPaneId === paneId)
    )
      return layout
    return {
      ...layout,
      focusedPaneId: paneId,
      panes: layout.panes.map((item) => (item.id === paneId ? { ...item, activeWidgetIndex: index } : item)),
    }
  })
}

export function closePaneWidget(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  index: number,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const pane = layout.panes.find((item) => item.id === paneId)
    if (!pane || !Number.isInteger(index) || index < 0 || index >= pane.widgets.length) return layout
    const widgets = pane.widgets.filter((_, current) => current !== index)
    const activeWidgetIndex =
      widgets.length === 0
        ? -1
        : Math.min(
            pane.activeWidgetIndex > index ? pane.activeWidgetIndex - 1 : pane.activeWidgetIndex,
            widgets.length - 1,
          )
    return {
      ...layout,
      focusedPaneId: paneId,
      panes: layout.panes.map((item) => (item.id === paneId ? { ...item, widgets, activeWidgetIndex } : item)),
    }
  })
}

export function closePane(state: WorkspaceState, workspaceId: string, paneId: PaneId): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    if (!layout.panes.some((pane) => pane.id === paneId)) return layout
    if (layout.panes.length === 1) {
      if (layout.panes[0].widgets.length === 0 && layout.maximizedPaneId === null) return layout
      return { ...layout, panes: [{ ...layout.panes[0], widgets: [], activeWidgetIndex: -1 }], maximizedPaneId: null }
    }
    const panes = layout.panes.filter((pane) => pane.id !== paneId)
    return {
      ...layout,
      panes,
      tree: removeSplitLeaf(layout.tree, paneId),
      focusedPaneId: panes[0].id,
      maximizedPaneId: null,
    }
  })
}

/** ATAS 克隆：当前格子的活动面板复制一份，放在整个布局右侧的新格子里。 */
export function clonePaneWidget(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  newPaneId: PaneId,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const source = layout.panes.find((pane) => pane.id === paneId)
    if (
      !source ||
      layout.panes.length >= MAX_PANES ||
      !validId(newPaneId) ||
      layout.panes.some((pane) => pane.id === newPaneId)
    )
      return layout
    const original = source.widgets[source.activeWidgetIndex]
    const widgets = original ? [loneCopy(original)] : []
    const ratio = layout.panes.length / (layout.panes.length + 1)
    const tree: SplitNode = {
      kind: 'split',
      axis: 'row',
      ratio,
      defaultRatio: ratio,
      children: [layout.tree, { kind: 'pane', instanceId: newPaneId }],
    }
    return {
      ...layout,
      tree,
      panes: [...layout.panes, { id: newPaneId, widgets, activeWidgetIndex: widgets.length ? 0 : -1 }],
      focusedPaneId: newPaneId,
      maximizedPaneId: null,
    }
  })
}

export function isolatePane(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  closeAll = false,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const pane = layout.panes.find((item) => item.id === paneId)
    if (!pane) return layout
    return {
      panes: [closeAll ? { ...pane, widgets: [], activeWidgetIndex: -1 } : pane],
      tree: { kind: 'pane', instanceId: paneId },
      focusedPaneId: paneId,
      maximizedPaneId: null,
    }
  })
}

/** 「在新标签页中打开」：活动面板复制到一个新的顶层 Tab。 */
export function copyPaneToWorkspace(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  id: string,
): WorkspaceState {
  const source = state.workspaces.find((item) => item.id === workspaceId)
  const pane = source?.layout.panes.find((item) => item.id === paneId)
  if (
    !source ||
    !pane ||
    !validId(id) ||
    state.workspaces.length >= MAX_WORKSPACES ||
    state.workspaces.some((item) => item.id === id)
  )
    return state
  const active = pane.widgets[pane.activeWidgetIndex]
  const widgets = active ? [loneCopy(active)] : []
  const layout: WorkspaceLayout = {
    panes: [{ id: 'p1', widgets, activeWidgetIndex: widgets.length ? 0 : -1 }],
    tree: { kind: 'pane', instanceId: 'p1' },
    focusedPaneId: 'p1',
    maximizedPaneId: null,
  }
  return {
    ...state,
    workspaces: [
      ...state.workspaces,
      {
        id,
        ...autoNamed({ kind: 'tab', n: state.workspaces.length + 1 }),
        market: source.market,
        layout,
        pinned: [],
        sync: { ...source.sync },
        ...(source.drawingSync ? { drawingSync: source.drawingSync } : {}),
      },
    ],
  }
}

export function setSplitRatio(
  state: WorkspaceState,
  workspaceId: string,
  ratio: number,
  path: number[] = [],
): WorkspaceState {
  if (!Number.isFinite(ratio)) return state
  return updateLayout(state, workspaceId, (layout) => {
    if (layout.panes.length < 2) return layout
    const tree = replaceSplitRatio(layout.tree, path, Math.max(0.1, Math.min(0.9, Math.round(ratio * 1000) / 1000)))
    return tree === layout.tree ? layout : { ...layout, tree }
  })
}

export function dockPaneWidget(
  state: WorkspaceState,
  workspaceId: string,
  sourceId: PaneId,
  index: number,
  targetId: PaneId,
  side: DockSide,
  newPaneId: PaneId,
  targetIndex?: number,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const source = layout.panes.find((pane) => pane.id === sourceId)
    const target = layout.panes.find((pane) => pane.id === targetId)
    if (!source || !target || !Number.isInteger(index) || index < 0 || index >= source.widgets.length) return layout
    const widget = source.widgets[index]
    if (side === 'center' && sourceId === targetId) {
      if (targetIndex === undefined) return layout
      const to = Math.max(0, Math.min(targetIndex, source.widgets.length - 1))
      if (to === index) return layout
      const widgets = [...source.widgets]
      widgets.splice(to, 0, widgets.splice(index, 1)[0])
      return {
        ...layout,
        focusedPaneId: sourceId,
        panes: layout.panes.map((pane) => (pane.id === sourceId ? { ...pane, widgets, activeWidgetIndex: to } : pane)),
      }
    }
    if (side === 'center' && target.widgets.length >= MAX_WIDGETS_PER_PANE) return layout
    const widgetsLeft = source.widgets.length - 1
    if (
      side !== 'center' &&
      (layout.panes.length + (widgetsLeft === 0 && sourceId !== targetId ? 0 : 1) > MAX_PANES ||
        !validId(newPaneId) ||
        layout.panes.some((pane) => pane.id === newPaneId) ||
        (sourceId === targetId && source.widgets.length === 1))
    )
      return layout
    const widgets = source.widgets.filter((_, current) => current !== index)
    let panes = layout.panes.map((pane) =>
      pane.id === sourceId
        ? {
            ...pane,
            widgets,
            activeWidgetIndex:
              widgets.length === 0
                ? -1
                : Math.min(
                    pane.activeWidgetIndex > index ? pane.activeWidgetIndex - 1 : pane.activeWidgetIndex,
                    widgets.length - 1,
                  ),
          }
        : pane,
    )
    let tree = layout.tree
    if (widgets.length === 0 && sourceId !== targetId) {
      panes = panes.filter((pane) => pane.id !== sourceId)
      tree = removeSplitLeaf(tree, sourceId)
    }
    let focusedPaneId = targetId
    if (side === 'center') {
      const at =
        targetIndex === undefined ? target.widgets.length : Math.max(0, Math.min(targetIndex, target.widgets.length))
      panes = panes.map((pane) =>
        pane.id === targetId
          ? {
              ...pane,
              widgets: [...pane.widgets.slice(0, at), widget, ...pane.widgets.slice(at)],
              activeWidgetIndex: at,
            }
          : pane,
      )
    } else {
      panes = [...panes, { id: newPaneId, widgets: [widget], activeWidgetIndex: 0 }]
      tree = addSplitLeaf(tree, newPaneId, targetId, side === 'left' || side === 'right' ? 'row' : 'column')
      if (side === 'left' || side === 'top') tree = swapSplitLeaves(tree, newPaneId, targetId)
      focusedPaneId = newPaneId
    }
    return { ...layout, panes, tree, focusedPaneId, maximizedPaneId: null }
  })
}

/**
 * 把一个面板拖到别的格子（#1840，界面拖标题与 Agent 的 movePanel 共用）：zone 是目标格子的哪个区。
 * - 上 / 下 / 左 / 右：把目标格子按该方向一分为二（各 50%），面板放进新的那一半；
 * - 中间：并进目标格子的标签，排在末尾（options.index 给了就插在那个位置）并选中；同一格里拖到中间不动（给了 index 才是调标签次序）；
 * - 原格子空了就从树里删掉，兄弟补位；
 * - 不动的情况原样返回：面板或目标格子不存在 / 不在同一个工作区、区不认识、拖在原地（只有它一个面板的格子拖到自己的边上）、
 *   窗格或标签满了、options.size（目标格子眼下的像素宽高，界面给；Agent 不给就不查）放不下切开后的两半（见 zoneFits）。
 * newPaneId 是切出来的新格子的 id（只有边区用）。
 */
export function movePanel(
  state: WorkspaceState,
  widgetId: string,
  targetPaneId: PaneId,
  zone: DropZone,
  newPaneId: PaneId,
  options: { size?: { width: number; height: number }; index?: number } = {},
): WorkspaceState {
  if (!DROP_ZONES.includes(zone)) return state
  const found = findWidget(state, widgetId)
  if (!found) return state
  const { layout } = found.workspace
  const source = layout.panes.find((pane) => pane.widgets.some((widget) => widget.id === widgetId))
  if (!source || !layout.panes.some((pane) => pane.id === targetPaneId)) return state
  if (options.size && !zoneFits(zone, options.size)) return state
  const index = source.widgets.findIndex((widget) => widget.id === widgetId)
  return dockPaneWidget(
    state,
    found.workspace.id,
    source.id,
    index,
    targetPaneId,
    zone,
    newPaneId,
    zone === 'center' ? options.index : undefined,
  )
}

/** 窗格「移到左边 / 右边 / 上边 / 下边」：跟那个方向紧挨着的邻居窗格换位（内容随窗格走，分割比例不动）；那一侧没有邻居就原样返回。 */
export function movePane(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  direction: PaneDirection,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    const neighbour = paneNeighbour(layout.tree, paneId, direction)
    if (!neighbour) return layout
    return { ...layout, tree: swapSplitLeaves(layout.tree, paneId, neighbour), focusedPaneId: paneId }
  })
}

/**
 * 合并相邻格子（#2295，KatanaUI#107 差距表第 5 项）：paneId 这一格吞掉 direction 那边跟它共用一整条边的格子（见 split-tree.ts 的 mergeSplitLeaf），
 * 两格的面板并成标签，按位置排（左 / 上那格的在前），选中的仍是这一格原来选中的那个（这一格是空的就取对面那格选中的）。
 * 不动的情况原样返回：没有能合的邻居、合起来标签超过上限。焦点落在这一格，最大化取消。
 */
export function mergePane(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  direction: PaneDirection,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => mergedLayout(layout, paneId, direction) ?? layout)
}

/** 这一格能不能往 direction 合并（菜单项、命令搜索置灰用，跟 mergePane 同一套判断）。 */
export const canMergePane = (layout: WorkspaceLayout, paneId: PaneId, direction: PaneDirection): boolean =>
  mergedLayout(layout, paneId, direction) !== null

function mergedLayout(layout: WorkspaceLayout, paneId: PaneId, direction: PaneDirection): WorkspaceLayout | null {
  const merged = mergeSplitLeaf(layout.tree, paneId, direction)
  const keep = layout.panes.find((pane) => pane.id === paneId)
  const gone = merged && layout.panes.find((pane) => pane.id === merged.removed)
  if (!merged || !keep || !gone || keep.widgets.length + gone.widgets.length > MAX_WIDGETS_PER_PANE) return null
  const first = direction === 'left' || direction === 'up'
  const widgets = first ? [...gone.widgets, ...keep.widgets] : [...keep.widgets, ...gone.widgets]
  const activeWidgetIndex =
    keep.widgets.length === 0 ? gone.activeWidgetIndex : keep.activeWidgetIndex + (first ? gone.widgets.length : 0)
  return {
    ...layout,
    panes: layout.panes
      .filter((pane) => pane.id !== gone.id)
      .map((pane) => (pane.id === paneId ? { ...pane, widgets, activeWidgetIndex } : pane)),
    tree: merged.tree,
    focusedPaneId: paneId,
    maximizedPaneId: null,
  }
}

/**
 * 拆分格子（照 Blender 拆区域：从区域的角往左右拖是竖着拆、往上下拖是横着拆，2026-11-23 读自 Blender 5.3 手册
 * Interface › Window System › Areas；拖角的手势还没做，先给菜单与命令搜索的入口）：
 * 这一格一分为二各一半，原来的面板留在左 / 上，右 / 下多出一个空格子（空态，在里面挑面板），焦点落到新格子。
 * 窗格满了、newPaneId 不合法或已有时原样返回。
 */
export function splitPane(
  state: WorkspaceState,
  workspaceId: string,
  paneId: PaneId,
  side: 'right' | 'down',
  newPaneId: PaneId,
): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) => {
    if (
      !layout.panes.some((pane) => pane.id === paneId) ||
      layout.panes.length >= MAX_PANES ||
      !validId(newPaneId) ||
      layout.panes.some((pane) => pane.id === newPaneId)
    )
      return layout
    return {
      ...layout,
      panes: [...layout.panes, { id: newPaneId, widgets: [], activeWidgetIndex: -1 }],
      tree: addSplitLeaf(layout.tree, newPaneId, paneId, side === 'right' ? 'row' : 'column'),
      focusedPaneId: newPaneId,
      maximizedPaneId: null,
    }
  })
}

export function togglePaneMaximize(state: WorkspaceState, workspaceId: string, paneId: PaneId): WorkspaceState {
  return updateLayout(state, workspaceId, (layout) =>
    layout.panes.some((pane) => pane.id === paneId)
      ? { ...layout, focusedPaneId: paneId, maximizedPaneId: layout.maximizedPaneId === paneId ? null : paneId }
      : layout,
  )
}

/** 套预设时新图照着哪张图（联动组不跟：一起换品种就看不了几个品种了）：焦点格子里正看着的图，焦点不在图上就取第一张。 */
function sourceChart(layout: WorkspaceLayout, first: PanelInstance | undefined): PanelInstance | undefined {
  const pane = layout.panes.find((item) => item.id === layout.focusedPaneId)
  const active = pane?.widgets[pane.activeWidgetIndex]
  return active?.kind === 'chart' ? active : first
}

const chartLike = (chart: PanelInstance, source: PanelInstance | undefined): PanelInstance =>
  source?.symbol ? { ...chart, symbol: source.symbol, config: source.config } : chart

/** 这张图有没有自己的东西：设置过联动组、改过名、画过线的一律算有。 */
function isSpareChart(chart: PanelInstance, staying: readonly PanelInstance[]): boolean {
  if (
    chart.group !== null ||
    chart.title ||
    Object.values(chart.drawings ?? {}).some((drawings) => drawings.length > 0)
  )
    return false
  if (chart.symbol === null) return true
  const config = JSON.stringify(chart.config)
  return staying.some((other) => other.symbol === chart.symbol && JSON.stringify(other.config) === config)
}

/**
 * 套用多图排列预设（#706，预设见 split-tree.ts 的 LAYOUT_PRESETS）：图表所在的那块按预设重新分格，别的面板不动。
 * - 图表的那块：阅读顺序第一张图所在的窗格（工作区里没有图就用焦点窗格），整块换成预设的格子；
 * - 已有的图按阅读顺序（窗格的先后、同一格里标签的先后）一张一格填进去，原来只放着图的窗格（和空窗格）收掉；
 * - 格子比图多：多的格子放新图，沿用当前图的品种和设置（当前图没选品种就是空图，不放样本品种，决策记录 0009），由 newChart 造；
 * - 图比格子多：多出来的图当标签放进最后一格，只收掉空的和跟留下的图一模一样的；那块原来跟图同格的非图表面板也不删，当标签留在第一格；
 * - 非图表面板所在的其他窗格原样留着（只是拿走了里面的图）。
 * 格子 id：第一格沿用那块原来的窗格 id；第 i 格优先沿用第 i 张图原来那个要收掉的窗格 id（再套一次同一个预设时图不换窗格），
 * 不够的从 newPaneIds 里按顺序取。窗格或标签超过上限、newPaneIds 不够或不合法时原样返回（不套用，不丢东西）。
 * 焦点落在原来焦点窗格里那张图所在的格子，没有就落在第一格；最大化取消。
 */
export function applyLayoutPreset(
  state: WorkspaceState,
  workspaceId: string,
  preset: LayoutPresetId,
  newPaneIds: readonly PaneId[],
  newChart: () => PanelInstance,
): WorkspaceState {
  if (!isLayoutPreset(preset)) return state
  return updateLayout(state, workspaceId, (layout) => {
    const count = presetCount(preset)
    const byId = new Map(layout.panes.map((pane) => [pane.id, pane]))
    const order = splitLeaves(layout.tree).map((id) => byId.get(id)!)
    const charts = order.flatMap((pane) =>
      pane.widgets.filter((widget) => widget.kind === 'chart').map((widget) => ({ paneId: pane.id, widget })),
    )
    const anchorId = charts[0]?.paneId ?? layout.focusedPaneId
    const anchor = byId.get(anchorId)
    if (!anchor) return layout
    // 拿走图以后：图表那块原来的窗格让给格子；空了的窗格收掉；还有非图表面板的窗格留着。
    const rest = (pane: WorkspacePane) => pane.widgets.filter((widget) => widget.kind !== 'chart')
    const kept = order.filter((pane) => pane.id !== anchorId && rest(pane).length > 0)
    const removed = order.filter((pane) => pane.id !== anchorId && rest(pane).length === 0).map((pane) => pane.id)
    if (kept.length + count > MAX_PANES) return layout

    const fresh = [...newPaneIds]
    const used = new Set<PaneId>([anchorId, ...kept.map((pane) => pane.id)])
    const cellIds: PaneId[] = [anchorId]
    for (let index = 1; index < count; index += 1) {
      const own = charts[index]?.paneId
      let id = own !== undefined && removed.includes(own) && !used.has(own) ? own : undefined
      while (id === undefined && fresh.length > 0) {
        const next = fresh.shift()!
        if (validId(next) && !used.has(next) && !byId.has(next)) id = next
      }
      if (id === undefined) return layout
      used.add(id)
      cellIds.push(id)
    }
    // 多的格子沿用当前这张图的品种和设置（照 TradingView），当前图还没选品种就仍是空图。画的线不跟过去。
    const source = sourceChart(layout, charts[0]?.widget)
    const cells = cellIds.map((_, index) => [charts[index]?.widget ?? chartLike(newChart(), source)])
    cells[0].push(...rest(anchor))
    // 图变少时，没自己东西的图（空的，或跟留下的某张一模一样）收掉，不变成一排标签；撤销布局能找回来。
    const staying = charts.slice(0, count).map((item) => item.widget)
    cells[count - 1].push(
      ...charts
        .slice(count)
        .map((item) => item.widget)
        .filter((widget) => !isSpareChart(widget, staying)),
    )
    if (cells.some((widgets) => widgets.length > MAX_WIDGETS_PER_PANE)) return layout
    const tree = createPresetTree(preset, cellIds)
    if (!tree) return layout

    const focused = byId.get(layout.focusedPaneId)
    const focusedWidget = focused?.widgets[focused.activeWidgetIndex]
    // 焦点跟着原来的当前图走，哪怕它是图多出来、被收进末格当标签的那张（那一格就把它设成当前标签）；
    // 焦点原来在留下来的非图表窗格上就留在那里。
    const focusedCell = cells.findIndex((widgets) => focusedWidget !== undefined && widgets.includes(focusedWidget))
    const panes: WorkspacePane[] = [
      ...cellIds.map((id, index) => ({
        id,
        widgets: cells[index],
        activeWidgetIndex: index === focusedCell ? cells[index].indexOf(focusedWidget!) : 0,
      })),
      ...kept.map((pane) => {
        const widgets = rest(pane)
        const active = pane.widgets[pane.activeWidgetIndex]
        const activeWidgetIndex = Math.max(0, widgets.indexOf(active))
        return { ...pane, widgets, activeWidgetIndex }
      }),
    ]
    const nextTree = replaceSplitLeaf(
      removed.reduce((current, id) => removeSplitLeaf(current, id), layout.tree),
      anchorId,
      tree,
    )
    const keptFocus = kept.some((pane) => pane.id === layout.focusedPaneId) && focusedCell < 0
    return {
      panes,
      tree: nextTree,
      focusedPaneId: keptFocus ? layout.focusedPaneId : cellIds[Math.max(0, focusedCell)],
      maximizedPaneId: null,
    }
  })
}

/**
 * Tab / Shift+Tab 切当前图（#706）：从 paneId 那一格往后 / 往前找下一张看得见的图（格子的当前标签是图表），按阅读顺序，不绕回；
 * 没有（已经是最后一张 / 第一张，或这一格不是图）返回 null，键留给浏览器走焦点（不困住键盘，WCAG 2.1.2）。
 */
export function chartNeighbour(layout: WorkspaceLayout, paneId: PaneId, direction: 'next' | 'previous'): PaneId | null {
  const byId = new Map(layout.panes.map((pane) => [pane.id, pane]))
  const charts = splitLeaves(layout.tree).filter((id) => {
    const pane = byId.get(id)
    return pane?.widgets[pane.activeWidgetIndex]?.kind === 'chart'
  })
  const index = charts.indexOf(paneId)
  if (index < 0) return null
  return charts[index + (direction === 'next' ? 1 : -1)] ?? null
}

// ---- 面板实例 ----

export function findWidget(
  state: WorkspaceState,
  widgetId: string,
): { workspace: ConsoleWorkspace; widget: PanelInstance } | null {
  for (const workspace of state.workspaces) {
    for (const pane of workspace.layout.panes) {
      const widget = pane.widgets.find((item) => item.id === widgetId)
      if (widget) return { workspace, widget }
    }
  }
  return null
}

/** 改一个工作区（null 是所有工作区）里的面板：change 原样返回的不算改，没改的工作区、格子保持原来的对象。 */
export function mapWidgets(
  state: WorkspaceState,
  workspaceId: string | null,
  change: (widget: PanelInstance) => PanelInstance,
): WorkspaceState {
  let changed = false
  const workspaces = state.workspaces.map((workspace) => {
    if (workspaceId !== null && workspace.id !== workspaceId) return workspace
    let touched = false
    const panes = workspace.layout.panes.map((pane) => {
      let paneTouched = false
      const widgets = pane.widgets.map((widget) => {
        const next = change(widget)
        if (next !== widget) paneTouched = true
        return next
      })
      if (!paneTouched) return pane
      touched = true
      return { ...pane, widgets }
    })
    if (!touched) return workspace
    changed = true
    return { ...workspace, layout: { ...workspace.layout, panes } }
  })
  return changed ? { ...state, workspaces } : state
}

export function updateWidget(
  state: WorkspaceState,
  widgetId: string,
  change: (widget: PanelInstance) => PanelInstance,
): WorkspaceState {
  return mapWidgets(state, null, (widget) => (widget.id === widgetId ? change(widget) : widget))
}

/** 跨所有工作区更新同类面板（模板改名、删除后同步引用）。 */
export function updateWidgetsOfKind(
  state: WorkspaceState,
  kind: PanelKind,
  change: (widget: PanelInstance) => PanelInstance,
): WorkspaceState {
  return mapWidgets(state, null, (widget) => (widget.kind === kind ? change(widget) : widget))
}

function changeWidgetSymbol(widget: PanelInstance, symbol: string | null): PanelInstance {
  if (widget.symbol === symbol) return widget
  const config = widget.kind === 'orderBook' ? switchBookGrouping(widget.config, widget.symbol, symbol) : widget.config
  return { ...widget, symbol, config }
}

/** 联动组（ATAS 颜色组）：同一工作区同组面板共用品种。 */
export { MAX_SYMBOL_LENGTH, symbolFits }

export function setWidgetSymbol(state: WorkspaceState, widgetId: string, symbol: string | null): WorkspaceState {
  const found = findWidget(state, widgetId)
  if (!found) return state
  const { workspace, widget } = found
  // 没进联动组的多股对比图按「同一对」联（compare-link.ts）：进了别的组的那一张就算拆开了。
  const pair = widget.group === null ? comparePairOf(widget) : null
  return mapWidgets(state, workspace.id, (item) =>
    item.id === widgetId ||
    (item.group === widget.group && (widget.group !== null || (pair !== null && comparePairOf(item) === pair)))
      ? changeWidgetSymbol(item, symbol)
      : item,
  )
}

/** 只换这一个面板的品种，不带同组的（提醒的「看图」：调用处保证它没分组，同组的图和下单面板都不跟着换）。 */
export function setWidgetSymbolSolo(state: WorkspaceState, widgetId: string, symbol: string | null): WorkspaceState {
  const found = findWidget(state, widgetId)
  if (!found) return state
  return mapWidgets(state, found.workspace.id, (item) =>
    item.id === widgetId ? changeWidgetSymbol(item, symbol) : item,
  )
}

/** 别的窗口里同组的面板换了品种：这几个工作区里同一联动组的面板都跟着换（总是同步品种，与同步开关无关）。 */
export function setGroupSymbol(
  state: WorkspaceState,
  workspaceIds: readonly string[],
  group: LinkGroup,
  symbol: string | null,
): WorkspaceState {
  return workspaceIds.reduce(
    (current, workspaceId) =>
      mapWidgets(current, workspaceId, (item) => (item.group === group ? changeWidgetSymbol(item, symbol) : item)),
    state,
  )
}

/** 同一工作区、同一联动组、同类面板（不含自己）；anyKind 时不分类型（整页换日，#2423）。 */
export function groupPeers(state: WorkspaceState, widgetId: string, anyKind = false): PanelInstance[] {
  const found = findWidget(state, widgetId)
  if (!found || found.widget.group === null) return []
  return found.workspace.layout.panes
    .flatMap((pane) => pane.widgets)
    .filter(
      (item) =>
        item.id !== widgetId && item.group === found.widget.group && (anyKind || item.kind === found.widget.kind),
    )
}

export function setWidgetGroup(state: WorkspaceState, widgetId: string, group: LinkGroup | null): WorkspaceState {
  const found = findWidget(state, widgetId)
  if (!found) return state
  // 用户动了联动组，多股对比「默认成对」就到此为止（两张的标记一起去掉），之后只按联动组走。
  const pair = comparePairOf(found.widget)
  if (pair !== null)
    state = mapWidgets(state, found.workspace.id, (item) =>
      comparePairOf(item) === pair ? withoutComparePair(item) : item,
    )
  if (found.widget.group === group) return state
  const leader =
    group === null
      ? undefined
      : found.workspace.layout.panes
          .flatMap((pane) => pane.widgets)
          .find((item) => item.id !== widgetId && item.group === group)
  return updateWidget(state, widgetId, (widget) => ({
    ...(leader ? changeWidgetSymbol(widget, leader.symbol) : widget),
    group,
  }))
}

/** 存下（或清掉）这个工作区的回放会话。 */
export function setWorkspaceReplay(
  state: WorkspaceState,
  workspaceId: string,
  session: ReplaySave | null,
): WorkspaceState {
  return updateWorkspace(state, workspaceId, (workspace) => {
    if (session === null) {
      if (workspace.replay === undefined) return workspace
      const next = { ...workspace }
      delete next.replay
      return next
    }
    return { ...workspace, replay: session }
  })
}

// ---- 存档 ----

/** 自建嵌入页（page:<id>）的网址只留在页面定义里；读到或导出旧面板参数里的网址时丢掉，只留缩放值（#3473）。 */
function stripUserPageParamsUrl(widget: PanelInstance): PanelInstance {
  if (widget.kind !== 'analysis') return widget
  const { tool, definition, params } = widget.config.settings
  if (!isPageKey(tool) || definition || typeof params !== 'string' || params === '') return widget
  const cleaned = embedZoomText(readEmbedZoom(params))
  if (cleaned === params) return widget
  return {
    ...widget,
    config: { ...widget.config, settings: { ...widget.config.settings, params: cleaned } },
  }
}

function cleanUserPageParams(state: WorkspaceState): WorkspaceState {
  let changed = false
  const workspaces = state.workspaces.map((workspace) => {
    let wsChanged = false
    const panes = workspace.layout.panes.map((pane) => {
      let paneChanged = false
      const widgets = pane.widgets.map((widget) => {
        const next = stripUserPageParamsUrl(widget)
        if (next !== widget) paneChanged = true
        return next
      })
      if (!paneChanged) return pane
      wsChanged = true
      return { ...pane, widgets }
    })
    if (!wsChanged) return workspace
    changed = true
    return { ...workspace, layout: { ...workspace.layout, panes } }
  })
  return changed ? { ...state, workspaces } : state
}

export function serializeWorkspaceState(state: WorkspaceState): string {
  return JSON.stringify(cleanUserPageParams(state))
}

/** 本机存档才引用个人库。导出、模板仍携带可独立打开的源码。 */
export function localArchive(state: WorkspaceState, sources: Sources, scriptCommit?: string): string {
  const cleaned = cleanUserPageParams(state)
  const originals = cleaned.workspaces.flatMap((workspace) =>
    workspace.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.config)),
  )
  const missing = layerSources(originals, sources)
  const available = new Map([...missing, ...sources])
  const configs = new Map<PanelConfig, PanelConfig>()
  for (const original of originals) {
    const config = compactConfig(original, available)
    if (!isConfig(config)) throw new RangeError('Invalid panel config')
    configs.set(original, config)
  }
  // scriptCommit 必须在最前：脚本库按开头认这次提交（script-storage.ts）。
  const archive = {
    ...(scriptCommit ? { scriptCommit } : {}),
    ...(missing.size > 0 ? { scriptTexts: Object.fromEntries(missing) } : {}),
    ...cleaned,
  }
  return JSON.stringify(archive, (key, value) => (key === 'config' ? (configs.get(value) ?? value) : value))
}

function decodeTree(value: unknown, ids: Set<string>, seen = new Set<string>(), depth = 0): SplitNode | null {
  if (!value || typeof value !== 'object' || depth > MAX_PANES) return null
  const node = value as Partial<SplitNode>
  if (node.kind === 'pane') {
    if (typeof node.instanceId !== 'string' || !ids.has(node.instanceId) || seen.has(node.instanceId)) return null
    seen.add(node.instanceId)
    return { kind: 'pane', instanceId: node.instanceId }
  }
  if (
    node.kind !== 'split' ||
    (node.axis !== 'row' && node.axis !== 'column') ||
    !Array.isArray(node.children) ||
    node.children.length !== 2
  )
    return null
  const ratioOk = (ratio: unknown) => typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 && ratio < 1
  if (!ratioOk(node.ratio) || !ratioOk(node.defaultRatio)) return null
  const first = decodeTree(node.children[0], ids, seen, depth + 1)
  const second = decodeTree(node.children[1], ids, seen, depth + 1)
  if (!first || !second || (depth === 0 && seen.size !== ids.size)) return null
  return {
    kind: 'split',
    axis: node.axis,
    ratio: node.ratio!,
    defaultRatio: node.defaultRatio!,
    children: [first, second],
  }
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/** 体积按本机存档的写法算：脚本正文按版本去重、另外存，不占面板配置的额度。 */
export function isConfig(value: unknown): value is PanelConfig {
  if (!value || typeof value !== 'object') return false
  const config = value as Partial<PanelConfig>
  const settingsOk =
    !!config.settings &&
    typeof config.settings === 'object' &&
    !Array.isArray(config.settings) &&
    Object.values(config.settings).every(
      (item) => ['string', 'number', 'boolean'].includes(typeof item) || isStringArray(item),
    )
  const columnsOk =
    Array.isArray(config.columns) &&
    config.columns.every(
      (column) =>
        column &&
        typeof column.id === 'string' &&
        typeof column.visible === 'boolean' &&
        typeof column.width === 'number',
    )
  const toolbarOk = !!config.toolbar && isStringArray(config.toolbar.hidden) && isStringArray(config.toolbar.order)
  const layersOk = Array.isArray(config.layers) && config.layers.every((layer) => isLayer(layer) && validId(layer.id))
  return (
    settingsOk &&
    columnsOk &&
    toolbarOk &&
    layersOk &&
    (config.template === null || typeof config.template === 'string') &&
    JSON.stringify(compactConfig(config as PanelConfig, layerSources([config as PanelConfig]))).length <=
      MAX_CONFIG_BYTES
  )
}

function isInstance(value: unknown): value is PanelInstance {
  if (!value || typeof value !== 'object') return false
  const widget = value as Partial<PanelInstance>
  return (
    validId(widget.id) &&
    isPanelKind(widget.kind) &&
    (widget.title === undefined || (typeof widget.title === 'string' && validName(widget.title))) &&
    (widget.symbol === null || (typeof widget.symbol === 'string' && symbolFits(widget.symbol))) &&
    (widget.group === null || LINK_GROUPS.includes(widget.group as LinkGroup)) &&
    // 栏宽是界面偏好：只查是正的有限数，读时由 DockLayout 夹到当前范围。按范围校验会让旧存档（#1832 前最小 240）
    // 里一个拖窄过的面板整份判坏、工作区进「存档需恢复」。
    (widget.dockWidth === undefined || (Number.isFinite(widget.dockWidth) && (widget.dockWidth as number) > 0)) &&
    (widget.placed === undefined || (Number.isInteger(widget.placed) && widget.placed > 0)) &&
    isConfig(widget.config) &&
    (widget.drawings === undefined || isDrawingStore(widget.drawings)) &&
    (widget.board === undefined || isBoard(widget.board)) &&
    isAgentMark(widget)
  )
}

/** 按品种存的绘图：只查外形与大小，每个图形的细节在读出来时由图表包的 parseDrawings 筛。 */
function isDrawingStore(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return (
    Object.entries(value).every(([symbol, list]) => symbolFits(symbol) && Array.isArray(list) && list.length > 0) &&
    JSON.stringify(value).length <= MAX_DRAWINGS_BYTES
  )
}

function decodeLayout(value: unknown, sources?: Sources): WorkspaceLayout | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<WorkspaceLayout>
  if (!Array.isArray(candidate.panes) || candidate.panes.length < 1 || candidate.panes.length > MAX_PANES) return null
  const ids = new Set<PaneId>()
  const panes: WorkspacePane[] = []
  for (const pane of candidate.panes) {
    if (Array.isArray(pane?.widgets)) {
      for (const widget of pane.widgets) restoreScripts(widget?.config, sources, validId)
    }
    if (
      !pane ||
      !validId(pane.id) ||
      ids.has(pane.id) ||
      !Array.isArray(pane.widgets) ||
      pane.widgets.length > MAX_WIDGETS_PER_PANE ||
      !pane.widgets.every((widget) => isInstance(widget))
    )
      return null
    const expected = pane.widgets.length === 0 ? -1 : pane.activeWidgetIndex
    if (
      !Number.isInteger(pane.activeWidgetIndex) ||
      pane.activeWidgetIndex !== expected ||
      pane.activeWidgetIndex >= pane.widgets.length ||
      pane.activeWidgetIndex < -1
    )
      return null
    ids.add(pane.id)
    panes.push({ id: pane.id, widgets: structuredClone(pane.widgets), activeWidgetIndex: pane.activeWidgetIndex })
  }
  const widgetIds = panes.flatMap((pane) => pane.widgets.map((widget) => widget.id))
  if (new Set(widgetIds).size !== widgetIds.length) return null
  if (!validId(candidate.focusedPaneId) || !ids.has(candidate.focusedPaneId)) return null
  if (
    candidate.maximizedPaneId !== null &&
    (!validId(candidate.maximizedPaneId) || !ids.has(candidate.maximizedPaneId))
  )
    return null
  const tree = decodeTree(candidate.tree, ids)
  if (!tree) return null
  // 先校验完整原档（包括面板 ID 唯一），再归并旧交易页签。只作用于读出的副本，不写存储。
  return {
    panes: panes.map((pane) => {
      const migrated = accountPane(pane, MAX_CONFIG_BYTES)
      return { ...migrated, widgets: migrated.widgets.map(stripUserPageParamsUrl) }
    }),
    tree,
    focusedPaneId: candidate.focusedPaneId,
    maximizedPaneId: candidate.maximizedPaneId ?? null,
  }
}

/** 布局来源读不出来（形状不对）就当不知道，不拦整个存档（同回放会话）。 */
function decodeOrigin(value: unknown): WorkspaceOrigin | null {
  if (!value || typeof value !== 'object') return null
  const origin = value as { kind?: unknown; template?: unknown }
  if (origin.kind === 'default') return { kind: 'default' }
  if (origin.kind === 'template' && validId(origin.template)) return { kind: 'template', template: origin.template }
  if (origin.kind === 'myTemplate' && validId(origin.template)) return { kind: 'myTemplate', template: origin.template }
  return null
}

export function decodeWorkspaceState(raw: string, library?: Sources): WorkspaceState | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const candidate = value as {
    version?: unknown
    activeWorkspaceId?: unknown
    workspaces?: unknown
    scriptTexts?: unknown
  }
  if (
    candidate.version !== WORKSPACE_VERSION ||
    typeof candidate.activeWorkspaceId !== 'string' ||
    !Array.isArray(candidate.workspaces) ||
    candidate.workspaces.length < 1 ||
    candidate.workspaces.length > MAX_WORKSPACES
  )
    return null
  const sources = new Map([...scriptSources([], candidate.scriptTexts), ...(library ?? [])])
  const ids = new Set<string>()
  const workspaces: ConsoleWorkspace[] = []
  for (const item of candidate.workspaces as Partial<ConsoleWorkspace>[]) {
    if (
      !item ||
      !validId(item.id) ||
      ids.has(item.id) ||
      typeof item.name !== 'string' ||
      !validName(item.name) ||
      !MARKETS.includes(item.market as MarketScope)
    )
      return null
    if (
      !Array.isArray(item.pinned) ||
      item.pinned.length > MAX_PINNED ||
      !item.pinned.every(isPanelKind) ||
      new Set(item.pinned).size !== item.pinned.length
    )
      return null
    const layout = decodeLayout(item.layout, sources)
    if (!layout) return null
    ids.add(item.id)
    if (item.openedAt !== undefined && (typeof item.openedAt !== 'number' || !Number.isFinite(item.openedAt)))
      return null
    // 同步开关：每个通道都要写、都是布尔（存档格式变了直接换，不补旧存档缺的项）。
    const raw = item.sync as Partial<Record<SyncFlag, unknown>> | undefined
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const flags = Object.keys(DEFAULT_SYNC) as SyncFlag[]
    if (!flags.every((flag) => typeof raw[flag] === 'boolean')) return null
    const sync = Object.fromEntries(flags.map((flag) => [flag, raw[flag]])) as SyncFlags
    if (item.favorite !== undefined && item.favorite !== true) return null
    if (item.drawingSync !== undefined && item.drawingSync !== 'layout' && item.drawingSync !== 'global') return null
    // 会话读不出来（形状不对）就当没有，不拦整个存档。
    const replay = decodeReplaySave(item.replay)
    const autoName = decodeAutoName(item.autoName)
    const origin = decodeOrigin(item.origin)
    workspaces.push({
      id: item.id,
      name: item.name,
      ...(autoName ? { autoName } : {}),
      market: item.market as MarketScope,
      layout,
      pinned: [...item.pinned],
      sync,
      ...(item.drawingSync !== undefined ? { drawingSync: item.drawingSync as 'layout' | 'global' } : {}),
      ...(item.openedAt !== undefined ? { openedAt: item.openedAt } : {}),
      ...(item.favorite ? { favorite: true as const } : {}),
      ...(replay ? { replay } : {}),
      ...(origin ? { origin } : {}),
    })
  }
  if (!ids.has(candidate.activeWorkspaceId)) return null
  return { version: WORKSPACE_VERSION, activeWorkspaceId: candidate.activeWorkspaceId, workspaces }
}

export function loadWorkspaceState(
  storage: StoragePort,
  sources?: Sources,
): {
  state: WorkspaceState
  status: 'fresh' | 'restored' | 'invalid'
} {
  let raw: string | null
  try {
    raw = storage.getItem(WORKSPACE_STORAGE_KEY)
  } catch {
    return { state: initialWorkspaceState(), status: 'invalid' }
  }
  if (raw === null) return { state: initialWorkspaceState(), status: 'fresh' }
  const state = decodeWorkspaceState(raw, sources)
  if (!state) return { state: initialWorkspaceState(), status: 'invalid' }
  // 仅在启动时整理读出的副本。模板、导入和窗口间同步仍按各自的布局解码。
  for (const { layout } of state.workspaces) layout.panes = restoreAccountPanes(layout.panes)
  return { state, status: 'restored' }
}
