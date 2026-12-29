// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { BUILT_IN_BOARDS, builtInBoardSettings } from '../analysis/board'
import { BUILT_IN_TOOLS, builtInToolSettings } from '../analysis/tools'
import { isPanelKind, type PanelKind } from '../panels/catalog'
import type { PanelInstance, Settings } from '../panels/kit/types'
import { LINK_GROUPS, type LinkGroup } from '../ui/Led'
import { DEFAULT_SYNC, MAX_PANES, symbolFits, type SyncFlags, type WorkspaceLayout, type WorkspacePane } from './model'
import type { SplitNode } from './pane/split-tree'

// 工作区规格（#659，决策记录 0037）：Agent 一次交出整个工作区，分割树、每格放什么、哪几格同一联动组。
// 照 Tern 的 `layout:tab(spec)` 一棵分割树搭好一个标签页（docs.stencil.so/tern 的 Layout 一章，2026-10-23 读）；
// 树的形状跟我们自己的 split-tree 一样是二分的。先整份校验，有一处不对就整份不用，并列出每一处的原因。纯函数。

/**
 * tool：分析面板放哪份内置工具（BUILT_IN_TOOLS 的 id）；board：分析面板是哪份内置看板（BUILT_IN_BOARDS 的 id，一张网格里放好几份工具）。
 * 两个都只有 kind 是 analysis 时能写，只能写一个。
 */
export type PanelSpec = {
  kind: PanelKind
  symbol?: string
  group?: LinkGroup
  title?: string
  tool?: string
  board?: string
  /** 初始设置（如图表的周期 timeframe）：键值照面板自己的设置，只查形状（至多 8 项、值是标量），不认识的键面板忽略。内置模板用（每日复盘的两张图表周期）。 */
  settings?: Settings
}
export type LayoutSpec =
  | { panels: PanelSpec[] }
  | { split: 'row' | 'column'; ratio?: number; children: [LayoutSpec, LayoutSpec] }
export type WorkspaceSpec = { name?: string; layout: LayoutSpec; sync?: Partial<SyncFlags> }

const MAX_TABS = 8
const MAX_SETTINGS = 8
const MAX_NAME = 64
const SYNC_FLAGS = Object.keys(DEFAULT_SYNC)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= 1 && value.length <= max

export function parseWorkspaceSpec(
  raw: unknown,
): { ok: true; spec: WorkspaceSpec } | { ok: false; problems: string[] } {
  const problems: string[] = []
  if (!isRecord(raw)) return { ok: false, problems: [t`规格要是一个对象：要有 layout，可带 name、sync`] }
  if (raw.name !== undefined && !isText(raw.name, MAX_NAME)) problems.push(t`name 要是 1 到 ${MAX_NAME} 个字`)
  if (raw.sync !== undefined) {
    if (!isRecord(raw.sync)) problems.push(t`sync 要是对象，键是 ${SYNC_FLAGS.join('、')}`)
    else
      for (const [key, value] of Object.entries(raw.sync))
        if (!SYNC_FLAGS.includes(key) || typeof value !== 'boolean')
          problems.push(t`sync.${key} 不认识，或者不是 true / false`)
  }
  let panes = 0
  const groupSymbols = new Map<string, string>()

  const panel = (value: unknown, at: string): void => {
    if (!isRecord(value))
      return void problems.push(t`${at} 要是一个面板：要有 kind，可带 symbol、group、title、tool、board`)
    if (!isPanelKind(value.kind)) problems.push(t`${at}.kind 没有这种面板：${String(value.kind)}（可用的见 catalog()）`)
    if (value.symbol !== undefined && !(typeof value.symbol === 'string' && symbolFits(value.symbol)))
      problems.push(t`${at}.symbol 要是品种代码，如 BTCUSDT.BINANCE`)
    if (value.group !== undefined && !LINK_GROUPS.includes(value.group as LinkGroup))
      problems.push(t`${at}.group 是联动组 ${LINK_GROUPS.join('、')} 之一`)
    if (
      value.settings !== undefined &&
      (!isRecord(value.settings) ||
        Object.keys(value.settings).length > MAX_SETTINGS ||
        Object.values(value.settings).some((item) => !['string', 'number', 'boolean'].includes(typeof item)))
    )
      problems.push(t`${at}.settings 要是对象，至多 ${MAX_SETTINGS} 项，值是文字、数或 true / false`)
    if (value.title !== undefined && !isText(value.title, MAX_NAME))
      problems.push(t`${at}.title 要是 1 到 ${MAX_NAME} 个字`)
    if (value.tool !== undefined) {
      if (value.kind !== 'analysis') problems.push(t`${at}.tool 只有分析面板（kind 是 analysis）能写`)
      else if (!BUILT_IN_TOOLS.some((tool) => tool.id === value.tool))
        problems.push(t`${at}.tool 没有这份内置工具：${typeof value.tool === 'string' ? value.tool : '?'}`)
    }
    if (value.board !== undefined) {
      if (value.kind !== 'analysis') problems.push(t`${at}.board 只有分析面板（kind 是 analysis）能写`)
      else if (value.tool !== undefined) problems.push(t`${at} 的 tool 和 board 只能写一个`)
      else if (!BUILT_IN_BOARDS.some((board) => board.id === value.board))
        problems.push(t`${at}.board 没有这份内置看板：${typeof value.board === 'string' ? value.board : '?'}`)
    }
    // 联动组里的面板看同一个品种：同组写了两个不同的品种就说不清该看哪个。
    if (typeof value.group === 'string' && typeof value.symbol === 'string') {
      const seen = groupSymbols.get(value.group)
      if (seen !== undefined && seen !== value.symbol)
        problems.push(t`${at}.symbol 跟联动组 ${value.group} 里别的面板不一样（${seen}），同组只能看同一个品种`)
      else groupSymbols.set(value.group, value.symbol)
    }
  }

  const node = (value: unknown, at: string): void => {
    if (!isRecord(value))
      return void problems.push(t`${at} 要是一格（带 panels）或者一次分割（带 split、children，可带 ratio）`)
    if ('panels' in value) {
      panes += 1
      if (!Array.isArray(value.panels) || value.panels.length < 1 || value.panels.length > MAX_TABS)
        return void problems.push(t`${at}.panels 要有 1 到 ${MAX_TABS} 个面板（多个就是同一格里的标签）`)
      value.panels.forEach((item, index) => panel(item, `${at}.panels[${index}]`))
      return
    }
    if (value.split !== 'row' && value.split !== 'column')
      problems.push(t`${at}.split 是 row（左右分）或 column（上下分）`)
    if (value.ratio !== undefined && (typeof value.ratio !== 'number' || !(value.ratio >= 0.1 && value.ratio <= 0.9)))
      problems.push(t`${at}.ratio 是第一格占的比例，0.1 到 0.9`)
    if (!Array.isArray(value.children) || value.children.length !== 2)
      return void problems.push(t`${at}.children 要正好两个`)
    value.children.forEach((child, index) => node(child, `${at}.children[${index}]`))
  }

  node(raw.layout, 'layout')
  if (panes > MAX_PANES) problems.push(t`最多 ${MAX_PANES} 格，这份有 ${panes} 格`)
  return problems.length > 0 ? { ok: false, problems } : { ok: true, spec: raw as WorkspaceSpec }
}

/**
 * 按规格搭出工作区的布局。make 新建一个面板实例（设置从这类面板的默认模板来；给了初始设置就逐项套上，分析面板的内置工具走这条）；
 * 联动组里写了品种的，同组没写的也看它。
 * 第一格是焦点。
 */
export function buildLayout(
  spec: WorkspaceSpec,
  make: (kind: PanelKind, settings?: Settings) => PanelInstance,
): WorkspaceLayout {
  const groupSymbols = new Map<string, string>()
  const collect = (node: LayoutSpec) => {
    if ('panels' in node) {
      for (const item of node.panels) if (item.group && item.symbol) groupSymbols.set(item.group, item.symbol)
    } else node.children.forEach(collect)
  }
  collect(spec.layout)
  const panes: WorkspacePane[] = []
  const build = (node: LayoutSpec): SplitNode => {
    if ('panels' in node) {
      const id = `p${panes.length + 1}`
      const widgets = node.panels.map((item) => {
        const base = item.board
          ? (builtInBoardSettings(item.board) ?? undefined)
          : item.tool
            ? builtInToolSettings(item.tool)
            : undefined
        const instance = make(item.kind, item.settings ? { ...base, ...item.settings } : base)
        const symbol = item.symbol ?? (item.group ? groupSymbols.get(item.group) : undefined) ?? null
        return {
          ...instance,
          symbol,
          group: item.group ?? null,
          ...(item.title ? { title: item.title.trim() } : {}),
        }
      })
      panes.push({ id, widgets, activeWidgetIndex: 0 })
      return { kind: 'pane', instanceId: id }
    }
    const ratio = node.ratio ?? 0.5
    return {
      kind: 'split',
      axis: node.split,
      ratio,
      defaultRatio: ratio,
      children: [build(node.children[0]), build(node.children[1])],
    }
  }
  const tree = build(spec.layout)
  return { panes, tree, focusedPaneId: panes[0].id, maximizedPaneId: null }
}
