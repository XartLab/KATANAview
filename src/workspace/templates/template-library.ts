// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { allTiles, boardScreenRows, BOARD_COLS, BUILT_IN_BOARDS, parseBoard, type Board } from '../../analysis/board'
import { BUILT_IN_TOOLS } from '../../analysis/tools'
import { catalogItem, type MarketScope } from '../../panels/catalog'
import type { MyWorkspaceTemplate } from '../../panels/kit/host'
import type { PanelInstance } from '../../panels/kit/types'
import { splitCells, splitLeaves, type CellRect } from '../pane/split-tree'
import { myTemplateWorkspace, specCells, templateGroupsFor, WORKSPACE_TEMPLATES, type TemplateGroup } from './templates'
import type { LayoutSpec, PanelSpec } from '../workspace-spec'

// 模板库（#2723，对齐复盘吧首页模板库 Z106，84x.cn `/`）：「从模板新建」从一串菜单名字变成能搜、能筛、能排、能收藏的一个库。
// 这里是纯模型（无 DOM）：模板清单 + 收藏 + 最近用过 + 查询 → 排好序、过滤后的列表；对话框在 shell/TemplateLibraryDialog.tsx。
// 比复盘吧多的：搜索覆盖模板里的工具名（不只标题）；缩略图按模板真实的分格画；不编热度（它的「热门推荐」我们叫「精选」，取推荐序，不显示人数）。

/** 库里一份模板的缩略图格子：单位正方形里的比例（同 split-tree 的 CellRect），label 是格子里放的面板或工具的短名。 */
type ThumbCell = CellRect & { label: string }

type LibraryGroup = TemplateGroup | 'mine'

export type LibraryEntry = {
  id: string
  name: string
  description: string
  group: LibraryGroup
  /** 分组的短名（标签上写的：盘前、盘中……我的）。 */
  groupName: string
  /** 分组的全名（搜索也认它，如「A 股 · 盘前准备」）。 */
  groupTitle: string
  /** 对口的市场；null 是不限市场。 */
  market: MarketScope | null
  cells: ThumbCell[]
  /** 模板里放的面板与工具（看板里的每个工具都算一个），去重，按出现次序。 */
  tools: string[]
  mine: boolean
}

/** 筛选标签：分组，加「我的模板」「已收藏」。多选取并集。 */
export type LibraryTag = LibraryGroup | 'favorites'

/** 排序：推荐（代码里写死的精选次序）、最近用过、名称、随机；列表视图按「工具数」一列排时是 tools。 */
export type LibrarySort = 'recommend' | 'recent' | 'name' | 'random' | 'tools'

export type LibraryQuery = {
  text: string
  tags: ReadonlySet<LibraryTag>
  sort: LibrarySort
  /** 倒过来排（列表视图再点一次同一列）。最近用过倒过来时没用过的仍在最后。 */
  reverse?: boolean
  /** 随机排序的种子：同一个种子同一个次序（对话框每次打开、点「换一批」才换）。 */
  seed: number
}

/** 收藏与最近用过（个人偏好里存的，见 store.ts）：模板 id 的集合、模板 id → 最近一次用它建工作区的时间（毫秒）。 */
export type LibraryMemory = { favorites: ReadonlySet<string>; recents: Readonly<Record<string, number>> }

/** 精选取推荐序前几个：照复盘吧「热门推荐」一排的个数（84x.cn 首页，2026-12-06 读，一排 6 张）。 */
export const FEATURED_COUNT = 6

// 标签上的短名：照 #2723 实现决定第 2 条列的「盘前 / 盘中 / 盘后 / 题材 / 选股 / 工具 / 通用 / 交易所」。
const GROUP_SHORT: Record<LibraryGroup, () => string> = {
  trading: () => t({ message: '交易', context: '模板分组短名' }),
  general: () => t({ message: '通用', context: '模板分组短名' }),
  day: () => t({ message: '全天', context: '模板分组短名' }),
  pre: () => t({ message: '盘前', context: '模板分组短名' }),
  live: () => t({ message: '盘中', context: '模板分组短名' }),
  after: () => t({ message: '盘后', context: '模板分组短名' }),
  topic: () => t({ message: '题材', context: '模板分组短名' }),
  screen: () => t({ message: '选股', context: '模板分组短名' }),
  tools: () => t({ message: '工具', context: '模板分组短名' }),
  crypto: () => t({ message: '交易所', context: '模板分组短名' }),
  mine: () => t`我的模板`,
}
export const groupShortName = (group: LibraryGroup): string => GROUP_SHORT[group]()

const toolName = (id: string): string => BUILT_IN_TOOLS.find((tool) => tool.id === id)?.name ?? id
const panelName = (kind: string): string => catalogItem(kind)?.name ?? kind

/** 看板的格子画进一格（cell）里：看板的列数固定 40，行数取一屏的行数（同网格的排法，board.ts 的 boardScreenRows）。 */
function boardCells(board: Board, cell: CellRect): ThumbCell[] {
  const rows = boardScreenRows(board)
  return board.tiles.map((tile) => ({
    x: cell.x + (tile.x / BOARD_COLS) * cell.width,
    y: cell.y + (tile.y / rows) * cell.height,
    width: (tile.w / BOARD_COLS) * cell.width,
    height: (tile.h / rows) * cell.height,
    label: toolName(tile.tools[tile.active] ?? tile.tools[0] ?? ''),
  }))
}

/** 一格叠着几个面板时写第一个的名字，后面带「+N」（同格里的页签）。 */
const stackLabel = (names: readonly string[]): string =>
  names.length > 1 ? `${names[0]} +${names.length - 1}` : (names[0] ?? '')

/** 规格的格子，阅读顺序（同 specCells 的编号次序）。 */
function specLeaves(layout: LayoutSpec): PanelSpec[][] {
  return 'panels' in layout ? [layout.panels] : layout.children.flatMap(specLeaves)
}

const builtInBoard = (id: string | undefined) => (id ? BUILT_IN_BOARDS.find((item) => item.id === id) : undefined)

function specPanelTools(panel: PanelSpec): string[] {
  const board = builtInBoard(panel.board)
  if (board) return allTiles(board.board).flatMap((tile) => tile.tools.map(toolName))
  if (panel.tool) return [toolName(panel.tool)]
  return [panelName(panel.kind)]
}

function widgetBoard(widget: PanelInstance): Board | null {
  if (widget.kind !== 'analysis') return null
  const text = widget.config.settings.board
  return typeof text === 'string' && text !== '' ? parseBoard(text) : null
}

/** 一个面板的名字：放了内置工具的分析面板（设置里的 tool，同 builtInToolSettings 写进去的）写工具名，别的写面板名。 */
function widgetName(widget: PanelInstance): string {
  const tool = widget.kind === 'analysis' ? widget.config.settings.tool : undefined
  return typeof tool === 'string' && tool !== '' ? toolName(tool) : panelName(widget.kind)
}

const widgetTools = (widget: PanelInstance): string[] => {
  const board = widgetBoard(widget)
  return board ? allTiles(board).flatMap((tile) => tile.tools.map(toolName)) : [widgetName(widget)]
}

const unique = (names: readonly string[]): string[] => [...new Set(names.filter((name) => name !== ''))]

/**
 * 库里的全部模板，按推荐序：我的模板在最前（同菜单），其后按工作区的市场排过的分组（templateGroupsFor），组内照原来的次序。
 * 推荐序是现有产品分组，不是热度（我们没有使用人数的数据）。我的模板存档读不出来的不列（同菜单）。
 */
export function libraryEntries(market: MarketScope, mine: readonly MyWorkspaceTemplate[]): LibraryEntry[] {
  const own = mine.flatMap((template): LibraryEntry[] => {
    const workspace = myTemplateWorkspace(template)
    if (!workspace) return []
    const panes = new Map(workspace.layout.panes.map((pane) => [pane.id, pane]))
    const ids = splitLeaves(workspace.layout.tree)
    const rects = splitCells(workspace.layout.tree)
    const tools = unique(workspace.layout.panes.flatMap((pane) => pane.widgets.flatMap(widgetTools)))
    const cells = rects.flatMap((rect, index): ThumbCell[] => {
      const widgets = panes.get(ids[index])?.widgets ?? []
      const board = widgets.length === 1 ? widgetBoard(widgets[0]) : null
      return board ? boardCells(board, rect) : [{ ...rect, label: stackLabel(widgets.map(widgetName)) }]
    })
    return [
      {
        id: template.id,
        name: template.name,
        description: t`${ids.length} 格：${tools.slice(0, 4).join('、')}${tools.length > 4 ? '…' : ''}`,
        group: 'mine',
        groupName: groupShortName('mine'),
        groupTitle: groupShortName('mine'),
        market: workspace.market === 'all' ? null : workspace.market,
        cells,
        tools,
        mine: true,
      },
    ]
  })
  const builtIn = templateGroupsFor(market).flatMap((group) =>
    WORKSPACE_TEMPLATES.filter((template) => template.group === group.id).map((template): LibraryEntry => {
      const spec = template.spec()
      const leaves = specLeaves(spec.layout)
      const cells = specCells(spec).flatMap((rect, index): ThumbCell[] => {
        const panels = leaves[index] ?? []
        const board = panels.length === 1 ? builtInBoard(panels[0].board) : undefined
        return board
          ? boardCells(board.board, rect)
          : [{ ...rect, label: stackLabel(panels.map((panel) => panelName(panel.kind))) }]
      })
      return {
        id: template.id,
        name: template.name(),
        description: template.description(),
        group: template.group,
        groupName: groupShortName(template.group),
        groupTitle: group.name(),
        market: group.markets?.[0] ?? null,
        cells,
        tools: unique(leaves.flat().flatMap(specPanelTools)),
        mine: false,
      }
    }),
  )
  return [...own, ...builtIn]
}

/**
 * 搜索：模板名、说明、分组名（短名与全名）、模板里的面板与工具名，大小写不敏感的子串匹配（中文直接子串）。
 * 空格分开的几个词都要命中（每个词可以落在不同的字段上）。空串什么都命中。
 */
export function matchesText(entry: LibraryEntry, text: string): boolean {
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return true
  const haystack = [entry.name, entry.description, entry.groupName, entry.groupTitle, ...entry.tools]
    .join('\n')
    .toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

function matchesTags(entry: LibraryEntry, tags: ReadonlySet<LibraryTag>, memory: LibraryMemory): boolean {
  if (tags.size === 0) return true
  return (
    tags.has(entry.group) ||
    (entry.mine && tags.has('mine')) ||
    (tags.has('favorites') && memory.favorites.has(entry.id))
  )
}

/** 带种子的伪随机数（mulberry32，公有领域算法）：同一个种子出同一串数。 */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items]
  const next = random(seed)
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(next() * (index + 1))
    ;[out[index], out[other]] = [out[other], out[index]]
  }
  return out
}

// 名称按拼音排（中文界面），西文名字照字母；数字按数值（「4 图」排在「10 …」前）。
const collator = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' })

/** 过滤并排序。entries 要是推荐序（libraryEntries 给的次序），别的排序同分时照它。 */
export function queryLibrary(
  entries: readonly LibraryEntry[],
  query: LibraryQuery,
  memory: LibraryMemory,
): LibraryEntry[] {
  const kept = entries.filter((entry) => matchesTags(entry, query.tags, memory) && matchesText(entry, query.text))
  const flip = <T>(list: T[]): T[] => (query.reverse ? list.reverse() : list)
  switch (query.sort) {
    case 'recommend':
      return flip(kept)
    case 'name':
      return flip([...kept].sort((a, b) => collator.compare(a.name, b.name)))
    case 'tools':
      // 默认工具多的在前；同数照推荐序（toSorted 是稳定排序）。
      return flip([...kept].sort((a, b) => b.tools.length - a.tools.length))
    case 'random':
      return shuffled(kept, query.seed)
    case 'recent': {
      const used = kept.filter((entry) => memory.recents[entry.id] !== undefined)
      const unused = kept.filter((entry) => memory.recents[entry.id] === undefined)
      return [...flip([...used].sort((a, b) => memory.recents[b.id] - memory.recents[a.id])), ...unused]
    }
  }
}

/** 精选：推荐序里前 FEATURED_COUNT 份内置模板，去掉已收藏的（收藏的已经在手边）。不含我的模板（不是我们选的）。 */
export function featuredEntries(entries: readonly LibraryEntry[], memory: LibraryMemory): LibraryEntry[] {
  return entries.filter((entry) => !entry.mine && !memory.favorites.has(entry.id)).slice(0, FEATURED_COUNT)
}

// ---- 收藏与最近用过的存档（个人偏好，跟「我的模板」同一份，#2723 实现决定第 3 条）----

/** 最多记多少份：同个人偏好里别的收藏列表（store.ts loadPrefs 的 list()，指标收藏等都截 200）。 */
export const MAX_TEMPLATE_MEMORY = 200
const MAX_TEMPLATE_ID = 64

const isTemplateId = (id: unknown): id is string =>
  typeof id === 'string' && id.length >= 1 && id.length <= MAX_TEMPLATE_ID

export function decodeTemplateFavorites(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter(isTemplateId))].slice(0, MAX_TEMPLATE_MEMORY)
}

export function decodeTemplateRecents(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const kept = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, number] =>
      isTemplateId(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0,
  )
  return Object.fromEntries([...kept].sort((a, b) => b[1] - a[1]).slice(0, MAX_TEMPLATE_MEMORY))
}

/** 收藏 / 取消收藏一份模板（新收藏的排最前）。 */
export const toggleTemplateFavorite = (list: readonly string[], id: string): string[] =>
  list.includes(id) ? list.filter((item) => item !== id) : [id, ...list].slice(0, MAX_TEMPLATE_MEMORY)

/** 记下用这份模板建了一个工作区；超过上限时丢最早的。 */
export function recordTemplateUse(
  recents: Readonly<Record<string, number>>,
  id: string,
  at: number,
): Record<string, number> {
  return decodeTemplateRecents({ ...recents, [id]: at })
}

/** 删掉一份我的模板时，收藏与最近用过里的它也去掉。 */
export function forgetTemplate(
  memory: { favorites: readonly string[]; recents: Readonly<Record<string, number>> },
  id: string,
): { favorites: string[]; recents: Record<string, number> } {
  const { [id]: _dropped, ...recents } = memory.recents
  return { favorites: memory.favorites.filter((item) => item !== id), recents }
}

/**
 * 搜索词落在模板里哪些工具上（名字与说明没命中的词才算）：卡片上写「含 …」，让人看出为什么搜到它。
 * 名字与说明已经把每个词都命中了就是空的。
 */
export function matchedTools(entry: LibraryEntry, text: string): string[] {
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean)
  const own = `${entry.name}\n${entry.description}`.toLowerCase()
  const rest = terms.filter((term) => !own.includes(term))
  if (rest.length === 0) return []
  return entry.tools.filter((tool) => rest.some((term) => tool.toLowerCase().includes(term)))
}
