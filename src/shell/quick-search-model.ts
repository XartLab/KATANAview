// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { CatalogItem, PanelKind } from '../panels/catalog'
import { catalogSettings } from '../panels/catalog-settings'
import type { ActionResult, PanelAction, Settings, ShellDialog } from '../panels/kit/types'
import { canMergePane, MAX_PANES, type ConsoleWorkspace } from '../workspace/model'
import {
  byDirection,
  PANE_DIRECTIONS,
  paneNeighbour,
  type LayoutPresetId,
  type PaneDirection,
} from '../workspace/split-tree'

// 命令搜索（#697）：Ctrl / ⌘ + K 打开，一个框里查画图工具、指标、命令、周期、设置项和面板，回车就做。
// 照 TradingView 的 Quick Search（2026-10-26 读自帮助中心 support/solutions/43000659671）：画图工具打名字就出、
// 「添加 / 打开 / 切换」这类命令、不进设置窗就能改的图表设置、空框时列「最近」。TradingView 的结果列表长什么样页面没写、截图读不到，待核对。
// 这里只有数据与纯函数：条目怎么从各个目录来、怎么搜、怎么排、选中以后经哪个入口做（图表的改动只走 panelAction）。
// 布局的命令（#2295，KatanaUI#107 差距表第 6 项）：最大化、拆分、合并、移动当前格子，套多图排列，切工作区；对的是聚焦的那一格，
// 能不能做跟格子菜单同一套判断（split-tree.ts、model.ts）。

export type QuickSearchKind =
  | 'drawing'
  | 'indicator'
  | 'command'
  | 'layout'
  | 'workspace'
  | 'whiteboard'
  | 'timeframe'
  | 'setting'
  | 'panel'

/** 同一档命中里类别的先后：画图工具与指标最常搜（TradingView 的说明也先讲这两样），面板最后。 */
const KIND_ORDER: readonly QuickSearchKind[] = [
  'drawing',
  'indicator',
  'command',
  'layout',
  'workspace',
  'whiteboard',
  'timeframe',
  'setting',
  'panel',
]

/** 对聚焦的格子做的布局命令。 */
export type LayoutCommand =
  | { op: 'maximize' }
  | { op: 'split'; side: 'right' | 'down' }
  | { op: 'merge'; direction: PaneDirection }
  | { op: 'move'; direction: PaneDirection }
  | { op: 'preset'; preset: LayoutPresetId }

/**
 * 选中以后做什么。chart：对当前图表依次做这几个面板动作（经 panelAction，跟界面与 window.katana 同一个入口）；
 * symbolSearch：在当前图表上打开品种搜索（换品种或叠加比较）；addPanel：在聚焦的格子里新开一个面板；dialog：打开外壳的对话框。
 */
export type QuickSearchRun =
  | { type: 'chart'; actions: readonly PanelAction[] }
  | { type: 'symbolSearch'; mode: 'switch' | 'compare' }
  | { type: 'addPanel'; kind: PanelKind; settings?: Settings }
  | { type: 'dialog'; dialog: ShellDialog }
  | { type: 'layout'; command: LayoutCommand }
  | { type: 'resetLayout' }
  | { type: 'workspace'; id: string }
  /** 打开一份白板（呈现：呈现区里替换当前呈现，没有呈现区就开浮窗，#2404）。 */
  | { type: 'present'; boardId: string }
  /** 呈现位后退 / 前进；呈现位上没东西时后退把刚关掉的再打开。 */
  | { type: 'presentStep'; direction: -1 | 1 }

export type QuickSearchEntry = {
  /** 稳定的 id（`类别:目录里的 id`），「最近」按它存。 */
  id: string
  kind: QuickSearchKind
  title: string
  /** 别名：英文原名、目录 id、所在的设置页；只靠别名命中时行上写「匹配 …」。 */
  aliases: readonly string[]
  /** 行上的灰字（设置项所在的页）。 */
  detail?: string
  /** 快捷键（快捷键表的写法），行尾画成键帽。 */
  keys?: string
  run: QuickSearchRun
}

/** 条目的来源：各个目录由调用的一方从真实的表里取（画图工具、指标目录、面板目录、周期预设、设置页），这里不写死。 */
export type QuickSearchSources = {
  drawingTools: readonly { id: string; name: string; keys?: string; aliases?: readonly string[] }[]
  indicators: readonly { ref: string; name: string; aliases: readonly string[] }[]
  panels: readonly CatalogItem[]
  timeframes: readonly (readonly [id: string, label: string])[]
  /** aliases 是中文源文：英文界面里敲中文也能搜到。 */
  settingsPages: readonly {
    id: string
    title: string
    aliases: readonly string[]
    items: readonly { id: string; title: string; aliases: readonly string[] }[]
  }[]
  /** 价格轴的几种坐标（图表设置 priceScale 的选项）。 */
  priceScales: readonly (readonly [id: string, label: string])[]
  /** 有没有可以操作的图表：没有时只列跟图表无关的条目。 */
  chart: boolean
  /** 聚焦的格子能做哪些布局命令（quickSearchLayout 算）；没给就不列布局命令。 */
  layout?: QuickSearchLayout
  /** 多图排列预设（名字按当时的界面语言）。 */
  presets?: readonly { id: LayoutPresetId; name: string; count: number }[]
  /** 白板文档（#2404）：最近使用的在前（调用的一方排好），输入「白板：名字」就能打开。 */
  whiteboards?: readonly { id: string; name: string }[]
  /** 能切过去的工作区（不含当前这个），keys 是 Ctrl+数字 那个键。 */
  workspaces?: readonly { id: string; name: string; keys?: string }[]
}

/** 聚焦的格子现在能做哪些布局命令。 */
export type QuickSearchLayout = {
  maximized: boolean
  /** 只有一格、主区窄到只显示一格时不能最大化（跟格子菜单一样）。 */
  canMaximize: boolean
  /** 格子还没满（MAX_PANES）。 */
  canSplit: boolean
  /** 能换位的方向、能合并的方向。 */
  move: readonly PaneDirection[]
  merge: readonly PaneDirection[]
  /** 最大化的快捷键（行尾画键帽）。 */
  maximizeKeys?: string
}

/** 按当前工作区算聚焦的格子能做哪些布局命令；narrow 是主区窄到只显示聚焦的格子。 */
export function quickSearchLayout(workspace: ConsoleWorkspace, narrow = false): QuickSearchLayout {
  const { layout } = workspace
  const pane = layout.focusedPaneId
  const move = byDirection((direction) => paneNeighbour(layout.tree, pane, direction) !== null)
  const merge = byDirection((direction) => canMergePane(layout, pane, direction))
  return {
    maximized: layout.maximizedPaneId === pane,
    canMaximize: layout.panes.length > 1 && !narrow,
    canSplit: layout.panes.length < MAX_PANES,
    move: PANE_DIRECTIONS.filter((direction) => move[direction]),
    merge: PANE_DIRECTIONS.filter((direction) => merge[direction]),
  }
}

const directionName = (direction: PaneDirection): string =>
  ({ left: t`左边`, right: t`右边`, up: t`上边`, down: t`下边` })[direction]

/** 布局的条目：最大化是命令（空框时列在「命令」里），其余归「布局」，打字才出。 */
function layoutEntries(layout: QuickSearchLayout): QuickSearchEntry[] {
  const out: QuickSearchEntry[] = []
  const run = (command: LayoutCommand): QuickSearchRun => ({ type: 'layout', command })
  if (layout.canMaximize)
    out.push({
      id: 'command:layout.maximize',
      kind: 'command',
      title: layout.maximized ? t`还原当前格子` : t`最大化当前格子`,
      aliases: ['maximize', 'restore', 'toggle maximize area'],
      ...(layout.maximizeKeys ? { keys: layout.maximizeKeys } : {}),
      run: run({ op: 'maximize' }),
    })
  if (layout.canSplit) {
    out.push({
      id: 'layout:split.right',
      kind: 'layout',
      title: t`向右拆分当前格子`,
      aliases: ['split', 'split right', 'vertical split'],
      run: run({ op: 'split', side: 'right' }),
    })
    out.push({
      id: 'layout:split.down',
      kind: 'layout',
      title: t`向下拆分当前格子`,
      aliases: ['split', 'split down', 'horizontal split'],
      run: run({ op: 'split', side: 'down' }),
    })
  }
  for (const direction of layout.merge) {
    const where = directionName(direction)
    out.push({
      id: `layout:merge.${direction}`,
      kind: 'layout',
      title: t`当前格子跟${where}的格子合并`,
      aliases: ['merge', 'join', `join ${direction}`],
      run: run({ op: 'merge', direction }),
    })
  }
  for (const direction of layout.move) {
    const where = directionName(direction)
    out.push({
      id: `layout:move.${direction}`,
      kind: 'layout',
      title: t`当前格子移到${where}`,
      aliases: ['move', 'swap', `move ${direction}`, t`交换`],
      run: run({ op: 'move', direction }),
    })
  }
  // 打「布局」找的是对这一格的操作：通用别名只给这几条，多图排列的 36 条不带，免得盖住它们（PR #2298 审查）。
  return out.map((entry) => ({ ...entry, aliases: [...entry.aliases, 'layout', t`布局`] }))
}

const chart = (...actions: PanelAction[]): QuickSearchRun => ({ type: 'chart', actions })

/** 跟图表无关的命令（打开窗口）。名字在调用时取当时的界面语言。 */
const shellCommands = (): QuickSearchEntry[] => [
  {
    id: 'command:settings',
    kind: 'command',
    title: t`打开设置`,
    aliases: ['settings', 'open settings'],
    run: { type: 'dialog', dialog: { type: 'settings' } },
  },
  {
    id: 'command:connections',
    kind: 'command',
    title: t`打开连接`,
    aliases: ['connections', 'data sources', 'open connections'],
    run: { type: 'dialog', dialog: { type: 'connections' } },
  },
]

/** 对当前图表的命令。 */
const chartCommands = (): QuickSearchEntry[] => [
  {
    id: 'command:symbol',
    kind: 'command',
    title: t`切换品种…`,
    aliases: ['change symbol', 'symbol search'],
    run: { type: 'symbolSearch', mode: 'switch' },
  },
  {
    id: 'command:compare',
    kind: 'command',
    title: t`添加比较品种…`,
    aliases: ['compare', 'add symbol'],
    run: { type: 'symbolSearch', mode: 'compare' },
  },
  {
    id: 'command:chartSettings',
    kind: 'command',
    title: t`打开图表设置`,
    aliases: ['chart settings'],
    run: chart({ type: 'settings', target: '' }),
  },
  {
    id: 'command:dropTool',
    kind: 'command',
    title: t`放下绘图工具`,
    aliases: ['cancel drawing'],
    run: chart({ type: 'drawingTool', tool: null }),
  },
]

/** 全部条目：图表的（有图表时）在前，跟图表无关的在后；同一类里按目录原来的先后。 */
export function quickSearchEntries(sources: QuickSearchSources): QuickSearchEntry[] {
  const out: QuickSearchEntry[] = []
  if (sources.chart) {
    for (const tool of sources.drawingTools)
      out.push({
        id: `drawing:${tool.id}`,
        kind: 'drawing',
        title: tool.name,
        aliases: [tool.id, ...(tool.aliases ?? [])],
        ...(tool.keys ? { keys: tool.keys } : {}),
        run: chart({ type: 'drawingTool', tool: tool.id }),
      })
    for (const item of sources.indicators)
      out.push({
        id: `indicator:${item.ref}`,
        kind: 'indicator',
        title: item.name,
        aliases: [...item.aliases, item.ref],
        run: chart({ type: 'addLayer', ref: item.ref }),
      })
    out.push(...chartCommands())
    for (const [id, label] of sources.timeframes)
      out.push({
        id: `timeframe:${id}`,
        kind: 'timeframe',
        title: label,
        aliases: [id],
        // 跟周期面板点一行一样：先回到时间柱，再换时间框架（chart/timeframes.ts 的 intervalSettings）。
        run: chart({ type: 'set', key: 'barType', value: 'time' }, { type: 'set', key: 'timeframe', value: id }),
      })
    for (const [id, label] of sources.priceScales)
      out.push({
        id: `setting:chart.priceScale.${id}`,
        kind: 'setting',
        title: t`价格轴：${label}`,
        aliases: ['price scale', id],
        detail: t`图表设置 › 价格轴`,
        run: chart({ type: 'set', key: 'priceScale', value: id }),
      })
  }
  if (sources.layout) out.push(...layoutEntries(sources.layout))
  for (const preset of sources.presets ?? []) {
    const name = preset.name
    out.push({
      id: `layout:preset.${preset.id}`,
      kind: 'layout',
      title: t`多图排列：${name}`,
      aliases: [preset.id, 'multi chart', `${preset.count} charts`],
      run: { type: 'layout', command: { op: 'preset', preset: preset.id } },
    })
  }
  out.push({
    id: 'command:resetLayout',
    kind: 'command',
    title: t`恢复默认布局…`,
    aliases: ['reset layout', 'restore default layout', 'default layout', t`重置布局`],
    run: { type: 'resetLayout' },
  })
  for (const workspace of sources.workspaces ?? [])
    out.push({
      id: `workspace:${workspace.id}`,
      kind: 'workspace',
      title: workspace.name,
      aliases: ['workspace', 'switch workspace', t`切换工作区`],
      ...(workspace.keys ? { keys: workspace.keys } : {}),
      run: { type: 'workspace', id: workspace.id },
    })
  for (const board of sources.whiteboards ?? []) {
    const name = board.name
    out.push({
      id: `whiteboard:${board.id}`,
      kind: 'whiteboard',
      title: t`白板：${name}`,
      aliases: [name, 'whiteboard', 'board'],
      run: { type: 'present', boardId: board.id },
    })
  }
  out.push(
    {
      id: 'command:present.back',
      kind: 'command',
      title: t`呈现后退（重新打开刚关掉的）`,
      aliases: ['present back', 'reopen closed presentation', 'back'],
      run: { type: 'presentStep', direction: -1 },
    },
    {
      id: 'command:present.forward',
      kind: 'command',
      title: t`呈现前进`,
      aliases: ['present forward', 'forward'],
      run: { type: 'presentStep', direction: 1 },
    },
  )
  out.push(...shellCommands())
  for (const page of sources.settingsPages) {
    const dialog: ShellDialog = { type: 'settings', page: page.id }
    out.push({
      id: `setting:${page.id}`,
      kind: 'setting',
      title: t`${page.title}设置`,
      aliases: [page.title, ...page.aliases],
      run: { type: 'dialog', dialog },
    })
    for (const item of page.items)
      out.push({
        id: `setting:${page.id}.${item.id}`,
        kind: 'setting',
        title: item.title,
        aliases: [page.title, ...item.aliases],
        detail: t`设置 › ${page.title}`,
        run: { type: 'dialog', dialog },
      })
  }
  for (const panel of sources.panels)
    out.push({
      // 内置分析工具的入口跟分析组件同一个 kind，id 带上工具才不重。
      id: panel.tool ? `panel:${panel.kind}:${panel.tool}` : `panel:${panel.kind}`,
      kind: 'panel',
      title: panel.name,
      aliases: [panel.kind],
      run: { type: 'addPanel', kind: panel.kind, settings: catalogSettings(panel) },
    })
  return out
}

export type QuickSearchHit = {
  entry: QuickSearchEntry
  /** 只靠别名命中时是那个别名（行上写「匹配 …」）。 */
  alias?: string
}

/** 一次最多列多少条（够翻，也不让几百行一起画）。 */
export const QUICK_SEARCH_LIMIT = 50

const terms = (query: string): string[] => query.trim().toLowerCase().split(/\s+/).filter(Boolean)
const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '')

/**
 * 搜：空白隔开的每个词都要出现在名字或某个别名里（不分大小写）。排序：名字与整个查询一样（不计空白）→ 名字以第一个词开头 →
 * 名字含全部的词 → 靠别名命中；同一档按类别（KIND_ORDER）、再按目录原来的先后。空查询没有结果（空框列的是 quickSearchDefault）。
 */
export function searchQuickSearch(
  entries: readonly QuickSearchEntry[],
  query: string,
  limit = QUICK_SEARCH_LIMIT,
): QuickSearchHit[] {
  const words = terms(query)
  if (words.length === 0) return []
  const whole = squash(query)
  const ranked: { hit: QuickSearchHit; rank: number; order: number; index: number }[] = []
  entries.forEach((entry, index) => {
    const title = entry.title.toLowerCase()
    const aliases = entry.aliases.map((alias) => alias.toLowerCase())
    if (!words.every((word) => title.includes(word) || aliases.some((alias) => alias.includes(word)))) return
    const inTitle = words.every((word) => title.includes(word))
    const rank = squash(entry.title) === whole ? 0 : title.startsWith(words[0]) ? 1 : inTitle ? 2 : 3
    const alias = inTitle
      ? undefined
      : entry.aliases.find((item) => words.some((word) => !title.includes(word) && item.toLowerCase().includes(word)))
    ranked.push({ hit: alias ? { entry, alias } : { entry }, rank, order: KIND_ORDER.indexOf(entry.kind), index })
  })
  return ranked
    .sort((a, b) => a.rank - b.rank || a.order - b.order || a.index - b.index)
    .slice(0, limit)
    .map(({ hit }) => hit)
}

/** 空框时列的两节：最近选过的（还在条目里的，按最近的先后）与全部命令。 */
export function quickSearchDefault(
  entries: readonly QuickSearchEntry[],
  recents: readonly string[],
): { recents: QuickSearchEntry[]; commands: QuickSearchEntry[] } {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return {
    recents: recents.flatMap((id) => byId.get(id) ?? []),
    commands: entries.filter((entry) => entry.kind === 'command'),
  }
}

/**
 * 命令搜索对哪张图表做：聚焦的格子正显示着图表就是它；不然是别的格子里正显示着的第一张图表（标签页后面藏着的不算，
 * 在看不见的图上拿起工具没有意义）；都没有是 null。有格子最大化、或主区窄到只显示聚焦的格子时（narrow），只看那一格：
 * 别的格子都藏着，改它们的图用户看不见。
 */
export function quickSearchChart(workspace: ConsoleWorkspace, narrow = false): string | null {
  const shown = (paneId: string) => {
    const pane = workspace.layout.panes.find((item) => item.id === paneId)
    const widget = pane?.widgets[pane.activeWidgetIndex]
    return widget?.kind === 'chart' ? widget.id : null
  }
  const only = workspace.layout.maximizedPaneId ?? (narrow ? workspace.layout.focusedPaneId : null)
  if (only) return shown(only)
  const focused = shown(workspace.layout.focusedPaneId)
  if (focused) return focused
  for (const pane of workspace.layout.panes) {
    const id = shown(pane.id)
    if (id) return id
  }
  return null
}

export type QuickSearchDeps = {
  /** 当前图表（quickSearchChart）；没有时图表的条目做不了。 */
  chartId: string | null
  panelAction: (widgetId: string, action: PanelAction) => ActionResult
  /** 在聚焦的格子里新开一个面板；放不下是 null。 */
  addPanel: (kind: PanelKind, settings?: Settings) => string | null
  openDialog: (dialog: ShellDialog) => void
  /** 对聚焦的格子做布局命令（经控制器，跟格子菜单同一个入口）。 */
  layout: (command: LayoutCommand) => ActionResult
  /** 恢复当前工作区的默认布局：先弹确认框（框由外壳挂着）；不能恢复（来源不知道）时返回原因。 */
  resetLayout: () => ActionResult
  /** 请这个窗口切到那个工作区（controller.requestWorkspace，要先拿到工作区的锁，所以是 Promise）。 */
  openWorkspace: (id: string) => Promise<ActionResult>
  /** 呈现一份白板、呈现位后退 / 前进（controller.present、presentStep）。 */
  present: (boardId: string) => ActionResult
  presentStep: (direction: -1 | 1) => ActionResult
}

const noChart = (): ActionResult => ({ ok: false, message: t`先打开一张图表` })

/** 做一个条目。图表的改动一律经 panelAction；几个动作依次做，有一个失败就停下，返回它的原因。 */
export function runQuickSearch(run: QuickSearchRun, deps: QuickSearchDeps): ActionResult | Promise<ActionResult> {
  switch (run.type) {
    case 'chart': {
      if (deps.chartId === null) return noChart()
      for (const action of run.actions) {
        const result = deps.panelAction(deps.chartId, action)
        if (!result.ok) return result
      }
      return { ok: true }
    }
    case 'symbolSearch':
      if (deps.chartId === null) return noChart()
      deps.openDialog({ type: 'instruments', widgetId: deps.chartId, mode: run.mode })
      return { ok: true }
    case 'addPanel':
      return deps.addPanel(run.kind, run.settings) === null ? { ok: false, message: t`这个格子放不下了` } : { ok: true }
    case 'dialog':
      deps.openDialog(run.dialog)
      return { ok: true }
    case 'layout':
      return deps.layout(run.command)
    case 'resetLayout':
      return deps.resetLayout()
    case 'workspace':
      return deps.openWorkspace(run.id)
    case 'present':
      return deps.present(run.boardId)
    case 'presentStep':
      return deps.presentStep(run.direction)
  }
}
