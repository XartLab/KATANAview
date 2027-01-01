// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { Problem } from '../i18n/problem'
import { CN_PENDING } from './cn-pending'
import { MONITOR_TOOL } from './monitor-feed'
import { WEB_PAGE_TOOL } from './web-page'

// 看板（#782，用户 2026-11-11 定「组件网格」方向）：一个分析面板里排一张网格，每格放一份分析工具，一格可以叠几个工具当页签。
// 网格照 OpenBB Workspace 的 40 列（docs.openbb.co/workspace 的 apps.json 一章，2026-11-11 读）；行数由格子撑出来，整张网格
// 填满面板，不出整页滚动条。功能照复盘吧 84x.cn 看盘工作台的「编辑布局」（2026-11-11 读自页面）：换位、加页签、移除、从组件库添加。
// 这里只有布局的纯模型：读、写、改；画在 panels/analysis 的 BoardBody。

export const BOARD_COLS = 40
/**
 * 一张看板最多几格、一格最多叠几个页签。待定：没有实测，24 是照复盘吧「短线盯盘」一屏 13 格留了近一倍估的，
 * 6 是照它一格最多的四个页签留了余量估的；上限的依据等 #782 里量过真实面板的渲染开销再定。
 */
export const MAX_BOARD_TILES = 24
export const MAX_TILE_TABS = 6
/** 存在面板设置里的布局文本最长多少字：24 格、每格的 id、位置、6 个工具编号约 4000 字，其余留给各工具的输入值（待定，同上）。 */
export const MAX_BOARD_CHARS = 16_000
const MAX_ROWS = 96
const MAX_ID = 32

/**
 * 看板格子的区域（决策记录 0059）：照报纸版式的阅读顺序，报头 → 头条 → 次级 → 边栏。
 * masthead：顶上一条，不带格头，只能在第 0 行；lead：头条带，所有头条格同 y 同 h，格头用正文字重；
 * secondary：其余，格头是小一号的灰字；rail：贴右边（x + w = 40），格头同次级。
 */
export const BOARD_REGIONS = ['masthead', 'lead', 'secondary', 'rail'] as const
export type BoardRegion = (typeof BOARD_REGIONS)[number]

/** 一格的区域：没写就是次级。 */
export const regionOf = (tile: Pick<BoardTile, 'region'>): BoardRegion => tile.region ?? 'secondary'

/** 区域定默认分量（KatanaUI 的 EmphasisProvider，KatanaUI#115）：报头 hero、头条与次级 standard、边栏 compact。 */
export const REGION_EMPHASIS: Readonly<Record<BoardRegion, 'hero' | 'standard' | 'compact'>> = {
  masthead: 'hero',
  lead: 'standard',
  secondary: 'standard',
  rail: 'compact',
}

export type BoardTile = {
  id: string
  /** 左上角在第几列、第几行（从 0 起），占几列、几行。 */
  x: number
  y: number
  w: number
  h: number
  /** 这一格叠着的工具（内置工具的编号），至少一个；active 是当前显示第几个。 */
  tools: string[]
  active: number
  /** 各工具里输入控件的值（JSON 文本，键是工具编号），跟分析面板的 params 设置是同一种东西。 */
  params?: Record<string, string>
  /**
   * 这一格在看板里的区域（决策记录 0059；用户 2026-11-11「先重做总览层级」：十格一样重，不知道先看哪）：
   * 报头、头条、次级、边栏，规则见 checkBoard；不写就是次级。区域定格头的样子与格子里工具的默认分量，不定坐标。
   */
  region?: BoardRegion
  /**
   * 这一格里各工具换成了哪种画法（issue #2225，决策记录 0058「落地」第 2 步）：工具编号 → 组件名（analysis/view-switch.ts 的候选之一）。
   * 选回原来的（默认）就删掉这一项；读出来后认不认由 applyView 按当时的候选定，认不得的当没选。
   */
  views?: Record<string, string>
}
/**
 * 看板的一页（#2194「盘前盘中盘后」：盘前、盘中、盘后三页）：id 在这张看板里不重复，页名按它从内置模板里取（pageName，跟着界面语言走）。
 * 一页就是一整张网格，各页的格子 id 也不重复（格子的输入值、放大状态按格子 id 认）。
 */
export type BoardPage = { id: string; tiles: BoardTile[] }
/**
 * preset：从哪份内置看板来的（名字按它取，跟着界面语言走）；用户改过布局也留着。
 * 分页的看板（pages）：tiles 永远是当前这一页的格子，别的代码（网格、适配、改布局的动作）只认 tiles，不知道有分页；
 * pages 里各页的格子在存之前才由 tiles 回写当前页（syncPages，boardText 调它）。没有 pages 就是一页的看板，跟以前一样。
 */
export type Board = {
  preset?: string
  tiles: BoardTile[]
  pages?: BoardPage[]
  page?: number
  /** 人手动换过页：停在 page；没换过的按北京时间落页（board-clock.ts）。 */
  pagePicked?: true
  /** 来自内置看板的哪一版（layoutKey）：版面跟它一样就是没改过，换新版面时自动跟上（board-upgrade.ts）。 */
  base?: string
}

/** 把键排好序再写成文本：同样的内容写出来一样，跟写的先后无关。 */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item,
  )

/** 版面的指纹：各页有哪些格、摆在哪、叠了什么、输入值与画法。停在哪一页、哪个页签不算，那是看的时候切的。 */
export function layoutKey(board: Board): string {
  const pages = syncPages(board).pages ?? [{ id: '', tiles: board.tiles }]
  const text = canonical(
    pages.map((page) => [
      page.id,
      page.tiles.map(({ id, x, y, w, h, tools, params = {}, views = {} }) => ({
        id,
        x,
        y,
        w,
        h,
        tools,
        params,
        views,
      })),
    ]),
  )
  // cyrb53（公有领域，bryc）：53 位，只用来认同一份内置版面，不防伪造。
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}
/**
 * 一张看板最多几页。待定：没有实测，6 是照复盘吧看盘工作台一个模板最多的页签数（盘前、盘中、盘后三个，留一倍）估的。
 */
export const MAX_BOARD_PAGES = 6

/** 分页的看板：当前页的格子写回 pages（别的页原样）。没分页原样返回。 */
export function syncPages(board: Board): Board {
  const { pages } = board
  if (!pages) return board
  const page = board.page ?? 0
  return { ...board, pages: pages.map((item, index) => (index === page ? { ...item, tiles: board.tiles } : item)) }
}

/** 分页的看板里按页号取一页，当成一张一页的看板用（给适配、测试读某一页的布局）；没有这一页返回 null。 */
export function pageView(board: Board, id: string): Board | null {
  const page = syncPages(board).pages?.find((item) => item.id === id)
  return page ? { ...(board.preset ? { preset: board.preset } : {}), tiles: page.tiles } : null
}

/** 这张看板所有页的所有格子（没分页就是 tiles）。 */
export const allTiles = (board: Board): BoardTile[] => {
  const synced = syncPages(board)
  return synced.pages ? synced.pages.flatMap((item) => item.tiles) : synced.tiles
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= MAX_ID

const isRegion = (value: unknown): value is BoardRegion => (BOARD_REGIONS as readonly unknown[]).includes(value)

function parseTile(value: unknown): BoardTile | null {
  if (!isRecord(value) || !isId(value.id)) return null
  const { x, y, w, h, tools, active, params, region, views } = value
  if (!isInt(x, 0, BOARD_COLS - 1) || !isInt(w, 1, BOARD_COLS) || x + w > BOARD_COLS) return null
  if (!isInt(y, 0, MAX_ROWS - 1) || !isInt(h, 1, MAX_ROWS) || y + h > MAX_ROWS) return null
  if (!Array.isArray(tools) || tools.length < 1 || tools.length > MAX_TILE_TABS || !tools.every(isId)) return null
  const saved: Record<string, string> = {}
  if (isRecord(params))
    for (const [key, text] of Object.entries(params))
      if (typeof text === 'string' && tools.includes(key)) saved[key] = text
  const chosen: Record<string, string> = {}
  if (isRecord(views))
    for (const [key, view] of Object.entries(views)) if (isId(view) && tools.includes(key)) chosen[key] = view
  return {
    id: value.id,
    x,
    y,
    w,
    h,
    tools: tools as string[],
    active: isInt(active, 0, tools.length - 1) ? active : 0,
    ...(Object.keys(saved).length > 0 ? { params: saved } : {}),
    ...(isRegion(region) && region !== 'secondary' ? { region } : {}),
    ...(Object.keys(chosen).length > 0 ? { views: chosen } : {}),
  }
}

/** 一格的区域跟它的位置对不上：哪一格、写的是什么区域、为什么。 */
export type BoardProblem = { tile: string; region: BoardRegion; reason: Problem }

/**
 * 区域跟位置对不对得上（决策记录 0059 第 1 条），报出对不上的格子与原因；规则只看位置，不改布局：
 * - 报头只能在第 0 行；
 * - 头条只有一个带：所有头条格的 y 和 h 相同，不同的以阅读顺序里第一个头条格为准，别的报出来；
 * - 边栏贴右边：x + w = 40。
 */
export function checkBoard(board: Board): BoardProblem[] {
  const problems: BoardProblem[] = []
  const band = [...board.tiles]
    .filter((tile) => tile.region === 'lead')
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id))[0]
  for (const tile of board.tiles) {
    const region = regionOf(tile)
    const wrong = (reason: Problem) => problems.push({ tile: tile.id, region, reason })
    if (region === 'masthead' && tile.y !== 0) wrong(msg`报头只能在第 0 行，这一格在第 ${tile.y} 行`)
    else if (region === 'lead' && band && (tile.y !== band.y || tile.h !== band.h))
      wrong(msg`一张看板只有一个头条带：头条格要和别的头条格同一行、同高（第 ${band.y} 行起、高 ${band.h}）`)
    else if (region === 'rail' && tile.x + tile.w !== BOARD_COLS)
      wrong(msg`边栏要贴右边（x + w = ${BOARD_COLS}），这一格到第 ${tile.x + tile.w} 列`)
  }
  return problems
}

/** 对不上位置的区域降成次级（不写区域）。 */
const demote = (board: Board, problems: readonly BoardProblem[]): Board => {
  if (problems.length === 0) return board
  const bad = new Set(problems.map((problem) => problem.tile))
  return {
    ...board,
    tiles: board.tiles.map((tile) => {
      if (!bad.has(tile.id)) return tile
      const { region: _dropped, ...rest } = tile
      return rest
    }),
  }
}

/** 读一组格子：写坏了（不是这种形状、超过上限、格子重名）返回 null；seen 是已经见过的格子 id（跨页也不许重名）。 */
function parseTiles(value: unknown, seen: Set<string>): BoardTile[] | null {
  if (!Array.isArray(value) || value.length > MAX_BOARD_TILES) return null
  const tiles: BoardTile[] = []
  for (const item of value) {
    const tile = parseTile(item)
    if (!tile || seen.has(tile.id)) return null
    seen.add(tile.id)
    tiles.push(tile)
  }
  return tiles
}

/**
 * 读面板设置里的布局文本，并报出降级的区域（编辑布局时给人看）。空串是「这个面板不是看板」，返回 null；
 * 写坏了（不是这种形状、格子重名）也返回 null，由面板照实说。区域跟位置对不上的格子降成次级，原因在 problems 里。
 * 分页的看板（写了 pages）按页读：每页各查一遍区域，tiles 是 page 指的那一页（越界回到第一页）。
 */
export function readBoard(text: unknown): { board: Board; problems: BoardProblem[] } | null {
  if (typeof text !== 'string' || text === '') return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null
  const preset = isId(raw.preset) ? { preset: raw.preset } : {}
  const seen = new Set<string>()
  if (raw.pages !== undefined) {
    if (!Array.isArray(raw.pages) || raw.pages.length < 1 || raw.pages.length > MAX_BOARD_PAGES) return null
    const pages: BoardPage[] = []
    const problems: BoardProblem[] = []
    for (const item of raw.pages) {
      if (!isRecord(item) || !isId(item.id) || pages.some((page) => page.id === item.id)) return null
      const tiles = parseTiles(item.tiles, seen)
      if (!tiles) return null
      const found = checkBoard({ tiles })
      problems.push(...found)
      pages.push({ id: item.id, tiles: demote({ tiles }, found).tiles })
    }
    const page = isInt(raw.page, 0, pages.length - 1) ? raw.page : 0
    const picked = raw.pagePicked === true ? { pagePicked: true as const } : {}
    const base = isId(raw.base) ? { base: raw.base } : {}
    return { board: { ...preset, tiles: pages[page].tiles, pages, page, ...picked, ...base }, problems }
  }
  const tiles = parseTiles(raw.tiles, seen)
  if (!tiles) return null
  const board: Board = { ...preset, tiles }
  const problems = checkBoard(board)
  return { board: demote(board, problems), problems }
}

/** 读面板设置里的布局文本；区域对不上位置的降成次级。 */
export const parseBoard = (text: unknown): Board | null => readBoard(text)?.board ?? null

/** 存进设置的文本。分页的看板写 { preset, page, pages }：当前页的格子先回写进 pages，不再另存一份 tiles。 */
export const boardText = (board: Board): string => {
  const synced = syncPages(board)
  if (!synced.pages) return JSON.stringify(synced)
  const { tiles: _current, ...rest } = synced
  return JSON.stringify(rest)
}

/** 网格有几行：最靠下的那一格的底边；空看板按 1 行。 */
export const boardRows = (board: Board): number =>
  board.tiles.reduce((rows, tile) => Math.max(rows, tile.y + tile.h), 1)

/** 新加的一格的大小：8 列 6 行，是旧的内置「A 股盘面」里榜单那一格的大小（一格能露出约 8 行）。 */
const NEW_W = 8
const NEW_H = 6

const overlaps = (tile: BoardTile, x: number, y: number, w: number, h: number): boolean =>
  x < tile.x + tile.w && tile.x < x + w && y < tile.y + tile.h && tile.y < y + h

/** 新格子放哪：从上到下、从左到右找第一处不压着别的格子的空位；现有的行里没有就排到最下面另起一行。 */
function freeSlot(board: Board, w: number, h: number): { x: number; y: number } {
  const rows = board.tiles.length > 0 ? boardRows(board) : 0
  for (let y = 0; y + h <= rows; y += 1)
    for (let x = 0; x + w <= BOARD_COLS; x += 1)
      if (!board.tiles.some((tile) => overlaps(tile, x, y, w, h))) return { x, y }
  return { x: 0, y: rows }
}

function freshId(board: Board): string {
  const taken = new Set(allTiles(board).map((tile) => tile.id))
  let n = taken.size + 1
  while (taken.has(`t${n}`)) n += 1
  return `t${n}`
}

/** 一格的位置与大小。 */
export type BoardPlace = { id: string; x: number; y: number; w: number; h: number }

/**
 * 一屏排多少行：网格按这个行数把面板的高度分匀，格子再多、排到这以下时才加行（整体变矮，仍然一屏）。
 * 24 行照参照仓库 order-flow-screener 的 GRID_ROWS（Apache-2.0，2026-11-12 读自 lib/layout/gridPanels.ts），内置的「A 股盘中」也是 24 行。
 */
export const BOARD_SCREEN_ROWS = 24
export const boardScreenRows = (board: Board): number => Math.max(BOARD_SCREEN_ROWS, boardRows(board))

/**
 * 一格最小多大：再小里面的表就读不了。普通格 4 列 3 行（1600 宽时约 160×96px，放得下名字加一个数、三行）；报头 8 列 2 行。
 * 待定：是照 1600×900 估的，没有逐个工具量过。
 */
export const tileMinSize = (tile: BoardTile): { w: number; h: number } =>
  regionOf(tile) === 'masthead' ? { w: 8, h: 2 } : { w: 4, h: 3 }

export type BoardAction =
  /** 切到这一格的第几个页签。 */
  | { type: 'activate'; tile: string; index: number }
  /** 加一个工具：给了 into 就叠进那一格当页签，没给就新开一格；新开的格子给了 size 就按这个大小（列、行），没给是默认的 8 × 6。 */
  | { type: 'add'; tool: string; into?: string; size?: { w: number; h: number } }
  /** 关掉这一格的第几个页签；只剩一个时整格移除。 */
  | { type: 'close'; tile: string; index: number }
  /** 整格移除。 */
  | { type: 'remove'; tile: string }
  /** 拖动、改大小之后各格的新位置与大小（网格算好、互不重叠的一整份）；没列到的格子不动。 */
  | { type: 'layout'; items: readonly BoardPlace[] }
  /** 记下这一格某个工具的输入值。 */
  | { type: 'params'; tile: string; tool: string; params: string }
  /** 这一格某个工具换画法：view 是组件名；null 是选回原来的（默认），删掉这一项。 */
  | { type: 'view'; tile: string; tool: string; view: string | null }
  /** 切到第几页（分页的看板；没分页、越界、已经在这一页都原样返回）。 */
  | { type: 'page'; index: number }

/** 改布局；改不了（没有那一格、格子满了、页签满了、那个工具这一格已经有了）原样返回。 */
export function applyBoardAction(board: Board, action: BoardAction): Board {
  const patch = (id: string, change: (tile: BoardTile) => BoardTile): Board => ({
    ...board,
    tiles: board.tiles.map((tile) => (tile.id === id ? change(tile) : tile)),
  })
  const find = (id: string) => board.tiles.find((tile) => tile.id === id)
  switch (action.type) {
    case 'page': {
      if (!board.pages || !isInt(action.index, 0, board.pages.length - 1) || action.index === (board.page ?? 0))
        return board
      const synced = syncPages(board)
      return { ...synced, page: action.index, pagePicked: true, tiles: synced.pages![action.index].tiles }
    }
    case 'activate': {
      const tile = find(action.tile)
      if (!tile || !isInt(action.index, 0, tile.tools.length - 1)) return board
      return patch(action.tile, (item) => ({ ...item, active: action.index }))
    }
    case 'add': {
      if (!isId(action.tool)) return board
      if (action.into !== undefined) {
        const tile = find(action.into)
        if (!tile || tile.tools.length >= MAX_TILE_TABS || tile.tools.includes(action.tool)) return board
        return patch(action.into, (item) => ({
          ...item,
          tools: [...item.tools, action.tool],
          active: item.tools.length,
        }))
      }
      if (board.tiles.length >= MAX_BOARD_TILES) return board
      // 大小不合法（不是整数、出了网格）就用默认的格子，不猜。
      const size =
        action.size && isInt(action.size.w, 1, BOARD_COLS) && isInt(action.size.h, 1, MAX_ROWS)
          ? action.size
          : { w: NEW_W, h: NEW_H }
      const slot = freeSlot(board, size.w, size.h)
      if (slot.y + size.h > MAX_ROWS) return board
      return {
        ...board,
        tiles: [...board.tiles, { id: freshId(board), ...slot, ...size, tools: [action.tool], active: 0 }],
      }
    }
    case 'close': {
      const tile = find(action.tile)
      if (!tile || !isInt(action.index, 0, tile.tools.length - 1)) return board
      if (tile.tools.length === 1) return { ...board, tiles: board.tiles.filter((item) => item.id !== action.tile) }
      const closed = tile.tools[action.index]
      const tools = tile.tools.filter((_, index) => index !== action.index)
      const params = Object.fromEntries(Object.entries(tile.params ?? {}).filter(([key]) => key !== closed))
      const views = Object.fromEntries(Object.entries(tile.views ?? {}).filter(([key]) => key !== closed))
      const { params: _dropped, views: _droppedViews, ...rest } = tile
      return patch(action.tile, () => ({
        ...rest,
        tools,
        active: Math.min(tile.active > action.index ? tile.active - 1 : tile.active, tools.length - 1),
        ...(Object.keys(params).length > 0 ? { params } : {}),
        ...(Object.keys(views).length > 0 ? { views } : {}),
      }))
    }
    case 'remove':
      return find(action.tile) ? { ...board, tiles: board.tiles.filter((item) => item.id !== action.tile) } : board
    case 'layout': {
      const places = new Map(action.items.map((item) => [item.id, item]))
      // 有一格出了界（不是整数、出了 40 列、行数超上限）就整份不用：网格给的应该是合法的，不合法说明哪里错了，不猜。
      for (const item of action.items) {
        if (!isInt(item.x, 0, BOARD_COLS - 1) || !isInt(item.w, 1, BOARD_COLS) || item.x + item.w > BOARD_COLS)
          return board
        if (!isInt(item.y, 0, MAX_ROWS - 1) || !isInt(item.h, 1, MAX_ROWS) || item.y + item.h > MAX_ROWS) return board
      }
      let moved = false
      const tiles = board.tiles.map((tile) => {
        const to = places.get(tile.id)
        if (!to || (to.x === tile.x && to.y === tile.y && to.w === tile.w && to.h === tile.h)) return tile
        moved = true
        return { ...tile, x: to.x, y: to.y, w: to.w, h: to.h }
      })
      // 一格都没动就原样返回（同一个对象）：网格每次重排都会报一遍布局，没变的不该再写一次设置。
      return moved ? { ...board, tiles } : board
    }
    case 'params': {
      const tile = find(action.tile)
      if (!tile || !tile.tools.includes(action.tool)) return board
      return patch(action.tile, (item) => ({ ...item, params: { ...item.params, [action.tool]: action.params } }))
    }
    case 'view': {
      const tile = find(action.tile)
      if (!tile || !tile.tools.includes(action.tool)) return board
      if (action.view !== null && !isId(action.view)) return board
      const { views: _dropped, ...rest } = tile
      const views = Object.fromEntries(
        Object.entries({ ...tile.views, [action.tool]: action.view }).filter(
          (entry): entry is [string, string] => entry[1] !== null,
        ),
      )
      // 没变就原样返回（同一个对象）：选回默认而本来就是默认，不该再写一次设置。
      if (JSON.stringify(views) === JSON.stringify(tile.views ?? {})) return board
      return patch(action.tile, () => ({ ...rest, ...(Object.keys(views).length > 0 ? { views } : {}) }))
    }
  }
}

/**
 * 这个分析面板是不是看板：有布局、而且没有给定义。给了定义（Agent 交的工具、「打开原表」）就是要看那份定义，
 * 布局是从默认模板继承来的也不算（审查意见，#1773）。布局写坏了也算看板：面板照实说读不出来。
 */
export const isBoardPanel = (settings: { board?: unknown; definition?: unknown }): boolean =>
  typeof settings.board === 'string' && settings.board !== '' && !settings.definition

/** 看板里用到的工具编号（不重复）。 */
export const boardTools = (board: Board): string[] => [...new Set(allTiles(board).flatMap((tile) => tile.tools))]

/** 是不是 A 股工具。单独一份与看板按同一条认（#3466）。 */
export const isAshareTool = (id: string): boolean => id.startsWith('cn-')

/** 是不是 A 股看板：取行情的格子全是 A 股工具（网页格、监控通知格不分市场）。涨跌颜色没选过时按它定（决策记录 0019）。 */
export const isAshareBoard = (board: Board): boolean => {
  const tools = boardTools(board).filter((id) => id !== WEB_PAGE_TOOL && id !== MONITOR_TOOL)
  return tools.length > 0 && tools.every(isAshareTool)
}

const tile = (
  id: string,
  at: readonly [x: number, y: number, w: number, h: number],
  tools: string[],
  region?: BoardRegion,
  params?: BoardTile['params'],
): BoardTile => ({
  id,
  x: at[0],
  y: at[1],
  w: at[2],
  h: at[3],
  tools,
  active: 0,
  ...(region ? { region } : {}),
  ...(params ? { params } : {}),
})

/** 涨停池工具（四个池一个下拉）预选哪个池：炸板、跌停、昨日涨停今日都是它下拉里的一项，不另做工具。 */
const POOL = (pool: 'cn.limitUp' | 'cn.broken' | 'cn.limitDown' | 'cn.prevLimitUp'): BoardTile['params'] => ({
  'cn-limit-pools': JSON.stringify({ pool }),
})

/** A 股事件日历在看板一格里只看一天（#2699）：盘前看今天，盘后看次日（下一个交易日），列表视图。 */
const EVENTS = (focus: 'today' | 'next'): BoardTile['params'] => ({
  'cn-events': JSON.stringify({ view: 'list', kinds: [], focus }),
})

// A 股的内置看板（#782 起头，#1801 照复盘吧补齐）：复盘吧「更多」里的 46 个页面与看盘工作台的三个模板（84x.cn，2026-11-12 读），
// 按它的分组（盘前准备、盘中盯盘、盘后复盘、题材研究、选股分析、实用工具）归成下面这些看板，一份看板一屏（40 列 × 24 行）。
// 搬的是模块与信息结构（每格放什么、怎么分组），不是它的代码、样式与研究文字。同一类的几页合成一份（如盘后总结明细表、A 股每日复盘、
// 复盘总览合进「盘后复盘」），相关的块叠成页签；还没接数据源的块（cn-pending.ts）模板里照写，摆出来时不占格子，看板底下收成一行「还没接上」（liveTiles、boardWaiting，#2271 第 1 条）。
// 没收的：「盘中实时看盘模板白色主题」是「综合看盘」换浅色，我们用主题切换；组件仓库就是看板的「添加组件」；早晚报是盘前的「早报」与盘后的「复盘总结」。
// 每格的行列是照 1600×900 估的，没有逐格实测。

export type BoardGroup = 'general' | 'day' | 'pre' | 'live' | 'after' | 'topic' | 'screen' | 'tools'

/** 模板菜单里的分组，顺序照复盘吧「更多」。 */
export const BOARD_GROUPS: readonly { id: BoardGroup; name: () => string }[] = [
  { id: 'general', name: () => t`通用` },
  // 一天从头看到尾的那张排在 A 股各组最前（#3124，用户 2026-12-26：它压在「盘后复盘」里找不到）。
  { id: 'day', name: () => t`A 股 · 全天看盘` },
  { id: 'pre', name: () => t`A 股 · 盘前准备` },
  { id: 'live', name: () => t`A 股 · 盘中盯盘` },
  { id: 'after', name: () => t`A 股 · 盘后复盘` },
  { id: 'topic', name: () => t`A 股 · 题材研究` },
  { id: 'screen', name: () => t`A 股 · 选股分析` },
  { id: 'tools', name: () => t`A 股 · 实用工具` },
]

export type BuiltInBoard = {
  id: string
  group: BoardGroup
  name: string
  description: string
  /** 摆出来的布局：只有已接上数据源的格子，没接上的块（cn-pending.ts）不占位，空出的地方由旁边的格子补上（liveTiles）。 */
  board: Board
  /** 这份模板写进了、但还没接上数据源的块的工具编号（#2271 第 1 条）：看板底下收成一行「还没接上」。 */
  waiting: string[]
  /** 分页的模板：各页的页号与页名（页名跟着界面语言走，存档里只存页号）；一页的模板没有。 */
  pages?: { id: string; name: string }[]
}

/** 还没接数据源的块的工具编号（cn-pending.ts）；接上后换成真工具、编号不变、从这里消失，下一次新建模板就回到格子里。 */
const PENDING_TOOLS: ReadonlySet<string> = new Set(CN_PENDING.map((module) => module.id))

/**
 * 去掉还没接数据源的块，摆出模板的实际布局（#2271 第 1 条）：
 * - 一格叠着的页签里没接上的先去掉；整格都没接上的格子去掉，它的地方由边对边贴着的邻格补上（左右邻格同 y 同高就横着长，上下邻格同 x 同宽就竖着长；
 *   头条格与报头只横着长，免得破坏区域的规则）；没有这样的邻格就空着，不猜（内置看板的测试盯着没有空洞）。
 * - 没有没接上的块，原样返回。
 */
export function liveTiles(tiles: readonly BoardTile[], pending: ReadonlySet<string>): BoardTile[] {
  if (!tiles.some((item) => item.tools.some((id) => pending.has(id)))) return tiles.map((item) => ({ ...item }))
  const kept: BoardTile[] = []
  const dropped: BoardTile[] = []
  for (const item of tiles) {
    const tools = item.tools.filter((id) => !pending.has(id))
    if (tools.length === 0) {
      dropped.push(item)
      continue
    }
    if (tools.length === item.tools.length) {
      kept.push({ ...item })
      continue
    }
    const current = item.tools[item.active]
    const { params, views, ...rest } = item
    const keep = (record: Record<string, string> | undefined) =>
      Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => tools.includes(key)))
    const nextParams = keep(params)
    const nextViews = keep(views)
    kept.push({
      ...rest,
      tools,
      active: Math.max(0, tools.indexOf(current)),
      ...(Object.keys(nextParams).length > 0 ? { params: nextParams } : {}),
      ...(Object.keys(nextViews).length > 0 ? { views: nextViews } : {}),
    })
  }
  for (const gap of dropped) {
    const left = kept.find((n) => n.y === gap.y && n.h === gap.h && n.x + n.w === gap.x)
    const right = kept.find((n) => n.y === gap.y && n.h === gap.h && n.x === gap.x + gap.w)
    const grow = (n: BoardTile) => regionOf(n) !== 'lead' && regionOf(n) !== 'masthead'
    const above = kept.find((n) => grow(n) && n.x === gap.x && n.w === gap.w && n.y + n.h === gap.y)
    const below = kept.find((n) => grow(n) && n.x === gap.x && n.w === gap.w && n.y === gap.y + gap.h)
    if (left) left.w += gap.w
    else if (right) {
      right.x = gap.x
      right.w += gap.w
    } else if (above) above.h += gap.h
    else if (below) {
      below.y = gap.y
      below.h += gap.h
    }
  }
  return kept
}

/** 模板里写了、现在还没接上的块（按它们在模板里出现的次序，不重复）。 */
const waitingTools = (tiles: readonly BoardTile[], pending: ReadonlySet<string>): string[] => [
  ...new Set(tiles.flatMap((item) => item.tools.filter((id) => pending.has(id)))),
]

const builtIn = (
  id: string,
  group: BoardGroup,
  name: () => string,
  description: () => string,
  tiles: () => BoardTile[],
): BuiltInBoard => ({
  id,
  group,
  get name() {
    return name()
  },
  get description() {
    return description()
  },
  get board() {
    return { preset: id, tiles: liveTiles(tiles(), PENDING_TOOLS) }
  },
  get waiting() {
    return waitingTools(tiles(), PENDING_TOOLS)
  },
})

/**
 * 分页的内置看板（#2194「盘前盘中盘后」）：每页一张整网格，没接上的块各页各自去掉（liveTiles），「还没接上」是各页合起来的。
 * 第一页是打开时的当前页。
 */
const builtInPaged = (
  id: string,
  group: BoardGroup,
  name: () => string,
  description: () => string,
  pages: () => { id: string; name: () => string; tiles: BoardTile[] }[],
): BuiltInBoard => ({
  id,
  group,
  get name() {
    return name()
  },
  get description() {
    return description()
  },
  get board() {
    const live = pages().map((page) => ({ id: page.id, tiles: liveTiles(page.tiles, PENDING_TOOLS) }))
    const board: Board = { preset: id, tiles: live[0]?.tiles ?? [], pages: live, page: 0 }
    return { ...board, base: layoutKey(board) }
  },
  get waiting() {
    return waitingTools(
      pages().flatMap((page) => page.tiles),
      PENDING_TOOLS,
    )
  },
  get pages() {
    return pages().map((page) => ({ id: page.id, name: page.name() }))
  },
})

const MASTHEAD = (id = 'masthead'): BoardTile => tile(id, [0, 0, 40, 2], ['cn-market-strip'], 'masthead')

/** 模板的全部（含整份都没接上的）；摆出来的见 BUILT_IN_BOARDS。 */
export const AUTHORED_BOARDS: readonly BuiltInBoard[] = [
  // ---- 盘中盯盘：看盘工作台的三个模板，与盘中动态明细表、快速涨幅、人气榜、题材库与星图、大盘云图、资金流向、情绪恐贪 ----
  // 「A 股盘面」（用户 2026-11-11 认可的看板，#782）：七格三层，一屏看全盘；下面的「综合看盘」是照复盘吧看盘工作台补齐的版本。
  builtIn(
    'cn-overview',
    'live',
    () => t`A 股盘面`,
    () => t`一屏看 A 股全盘：市场状态、板块热度、连板梯队、市场宽度、涨跌幅榜、成交额榜和盘中异动`,
    () => [
      MASTHEAD(),
      tile('boards', [0, 2, 13, 13], ['cn-hot-boards', 'cn-themes', 'cn-theme-rotation', 'cn-board-quadrant'], 'lead'),
      tile('ladder', [13, 2, 17, 13], ['cn-ladder-groups'], 'lead'),
      tile('changes', [30, 2, 10, 22], ['cn-market-changes']),
      tile('breadth', [0, 15, 10, 9], ['cn-market-breadth', 'cn-indices']),
      tile('movers', [10, 15, 10, 9], ['cn-gainers', 'cn-losers']),
      tile('active', [20, 15, 10, 9], ['cn-amount', 'cn-turnover']),
    ],
  ),
  // ---- 复盘：盘前、盘中、盘后三页（#2194）----
  // 复盘吧「盘前准备」「盘中盯盘」「盘后复盘」三组页面里的核心模板合成一张看板、三个页签：盘前（早报、隔夜外盘、指数、昨日涨停今日、资讯、公告、竞价、昨日题材；
  // 原来单列的「集合竞价」就是这里的竞价那一格）、盘中（原来的「综合看盘」；原来单列的「盘中动态」里指数在报头、涨停池与炸板池是涨停池工具下拉里的一项、板块排行在题材那一格，所以不再单列）、
  // 盘后（原来的「盘后复盘」）。每页一整张 40 × 24 的网格，各页的格子 id 带页号前缀（跨页不重名）；没接上的块各页各自去掉，「还没接上」是各页合起来的。
  // 各格的行列在 1920×1080 与 1366×768 下用 2026-12-25 收盘的真实数据量过（#3124）。
  builtInPaged(
    'cn-review',
    'day',
    () => t`盘前盘中盘后`,
    () => t`盘前、盘中、盘后三个页签：盘前准备、盘中一屏、盘后复盘各一整屏`,
    // 三页的格子照用户 2026-12-24 认可的样例摆（#3124）：哪一格讲什么、占多大都跟样例；样例里没有而这里原来就有的工具收在页签里。
    () => [
      {
        id: 'pre',
        name: () => t`盘前`,
        // 左上今天看什么（题材和它领头的票），右边竞价；下面隔夜外盘、昨天涨停的今天怎样、要提醒的、今天几点有什么。
        // 竞价只在服务 09:15–09:25 开着的日子才有数，没有的那天这一格先看明日连板概率（BoardTile 的 passed）。
        tiles: [
          tile('pre-focus', [0, 0, 25, 11], ['cn-focus-today', 'cn-theme-lanes', 'cn-theme-rotation'], 'lead'),
          tile('pre-next', [25, 0, 15, 17], ['cn-auction', 'cn-auction-score', 'cn-next-seal', 'cn-auction-hold']),
          tile('pre-overseas', [0, 11, 11, 8], ['cn-overseas', 'cn-us-themes', 'cn-indices', 'cn-fear-greed']),
          tile(
            'pre-prev',
            [11, 11, 14, 7],
            ['cn-prev-today', 'cn-seal-outcome', 'cn-limit-pools', 'cn-market-pulse'],
            undefined,
            POOL('cn.prevLimitUp'),
          ),
          tile('pre-news', [0, 19, 11, 5], ['cn-news']),
          tile('pre-notices', [11, 18, 14, 6], ['cn-reminders', 'cn-announcements']),
          tile('pre-events', [25, 17, 15, 7], ['cn-events', 'cn-morning-brief'], undefined, EVENTS('today')),
        ],
      },
      {
        id: 'main',
        name: () => t`主线`,
        // 一个主角：盘中先看这一页定主线，要看全再翻到「盘中」那张老看板，功能都在那里。
        tiles: [tile('main-stage', [0, 0, 40, 24], ['cn-day-trails'], 'lead')],
      },
      {
        id: 'live',
        name: () => t`盘中`,
        // 报头是全市场的数；头条带左边资金轮动、中间题材，连板梯队在右边从头条带一直到第三排；
        // 左下封得牢吗、右下炸板和量能。连板梯队比头条带高，不标「头条」（头条要同高）。
        tiles: [
          tile('live-masthead', [0, 0, 40, 3], ['cn-desk-pulse'], 'masthead'),
          tile(
            'live-money',
            [0, 3, 11, 8],
            ['cn-money-shift', 'cn-board-rotation', 'cn-board-rank', 'cn-fund-flow'],
            'lead',
          ),
          tile(
            'live-themes',
            [11, 3, 18, 8],
            ['cn-themes', 'cn-theme-lanes', 'cn-concept-map', 'cn-popularity'],
            'lead',
          ),
          tile('live-ladder', [29, 3, 11, 14], ['cn-ladder-replay', 'cn-ladder-groups']),
          tile('live-seal', [0, 11, 18, 13], ['cn-seal-book', 'cn-near-limit', 'cn-limit-up-feed', 'cn-limit-up-list']),
          tile('live-moves', [18, 11, 11, 6], ['cn-market-changes', 'cn-speed-up', 'cn-speed-down', 'cn-news']),
          tile(
            'live-broken',
            [18, 17, 11, 7],
            ['cn-broken-drop', 'cn-limit-pools', 'cn-seal-outcome', 'cn-resealed'],
            undefined,
            POOL('cn.limitDown'),
          ),
          tile('live-volume', [29, 17, 11, 7], ['cn-turnover-forecast', 'cn-intraday']),
        ],
      },
      {
        id: 'after',
        name: () => t`盘后`,
        // 报头是这几天的走势；左上题材轮动、右上题材龙头；下面情绪周期与明天、连板梯队、龙虎榜。
        tiles: [
          tile('after-masthead', [0, 0, 40, 2], ['cn-recap-head'], 'masthead'),
          tile(
            'after-rotation',
            [0, 2, 14, 10],
            ['cn-board-quadrant', 'cn-theme-rotation', 'cn-board-rank-rotation', 'cn-board-rank'],
            'lead',
          ),
          tile('after-lead', [14, 2, 26, 10], ['cn-theme-lanes', 'cn-next-seal', 'cn-market-breadth'], 'lead'),
          tile(
            'after-cycle',
            [0, 12, 14, 7],
            ['cn-sentiment-history', 'cn-market-phase', 'cn-close-compare', 'cn-daily-digest'],
          ),
          tile(
            'after-next',
            [0, 19, 14, 5],
            ['cn-events', 'cn-next-day', 'cn-recap', 'cn-announcements'],
            undefined,
            EVENTS('next'),
          ),
          tile(
            'after-ladder',
            [14, 12, 13, 12],
            ['cn-ladder-replay', 'cn-ladder-groups', 'cn-seal-outcome', 'cn-limit-pools'],
            undefined,
            POOL('cn.limitDown'),
          ),
          tile(
            'after-lhb',
            [27, 12, 13, 12],
            ['cn-dragon-tiger', 'cn-dragon-tiger-seats', 'cn-dragon-tiger-traders', 'cn-futures-oi'],
          ),
        ],
      },
    ],
  ),
  // 「题材涨停」（#2194）：复盘吧看盘工作台首屏的信息结构（84x.cn/t/live-desk，2026-11-20 读自页面）：上面一条市场全景，中间题材卡，
  // 下面涨停时间线与连板梯队两个页签。搬的是模块与摆法，样子是 Graphite 的。报头 5 行放得下全景条的大数与读数两行，是 1600×900 下估的，没有逐格实测。
  builtIn(
    'cn-theme-limit',
    'live',
    () => t`题材涨停`,
    () => t`上面是市场全景与预测成交，下面是题材卡和涨停瀑布图，页签里有涨停时间线与连板梯队`,
    () => [
      // #2739：顶条右边一格是预测成交（大数、口径、全天小图、昨日涨停今日表现）；全景条里的「预测成交」是同一个数，口径写在这一格。
      tile('pulse', [0, 0, 30, 5], ['cn-market-pulse'], 'masthead'),
      tile('forecast', [30, 0, 10, 5], ['cn-turnover-forecast']),
      // 题材卡与瀑布图同一格（搜索与点卡选题材要同时筛两处，跨格没有题材的联动通道）；时间线与梯队退到页签。
      tile('desk', [0, 5, 40, 19], ['cn-limit-desk', 'cn-limit-up-feed', 'cn-limit-ladder'], 'lead'),
    ],
  ),
  // 「寻龙看盘」（#2465）：复盘吧寻龙看盘最强题材页的信息结构（84x.cn/t/xlong/ticai，2026-11-30 读自页面）：顶上一条市场全景，
  // 左边晋级梯队与封板时点分布，右边题材卡加池子明细。报头 4 行：全景条本身约 94px，1600×1000 下一行约 37px，4 行（148px）放得下
  // 它再多出一点给读数折行的余地，多出的地方由全景条撑满（board.css），不留黑带（2026-11-30 在 1600×1000 实测，原来 5 行上下各一条约 45px 的空黑带）。
  builtIn(
    'cn-xunlong',
    'live',
    () => t`寻龙看盘`,
    () => t`题材龙头：顶部市场全景，左边晋级梯队与封板分布，右边最强题材卡与池子明细，点题材查到个股`,
    () => [
      tile('pulse', [0, 0, 40, 4], ['cn-market-pulse'], 'masthead'),
      tile('ladder', [0, 4, 14, 13], ['cn-ladder-groups']),
      tile('sealTimes', [0, 17, 14, 7], ['cn-seal-times']),
      tile('themes', [14, 4, 26, 20], ['cn-theme-pool'], 'lead'),
    ],
  ),
  builtIn(
    'cn-short',
    'live',
    () => t`短线盯盘`,
    () => t`短线机会与热点跟踪：涨跌分布、情绪、资金、云图、涨停生态、关注度、大盘直播、连板晋级、板块、涨速跌速`,
    () => [
      MASTHEAD(),
      tile('breadth', [0, 2, 20, 7], ['cn-market-breadth']),
      tile('flow', [20, 2, 20, 7], ['cn-fund-flow', 'cn-stock-flow']),
      tile('map', [0, 9, 10, 8], ['cn-sector-map', 'cn-concept-map']),
      tile('limitUp', [10, 9, 10, 8], ['cn-limit-up-feed', 'cn-resealed', 'cn-limit-pools'], 'lead'),
      tile('attention', [20, 9, 10, 8], ['cn-popularity', 'cn-soaring', 'cn-themes']),
      tile('news', [30, 9, 10, 15], ['cn-news', 'cn-market-changes']),
      tile('ladder', [0, 17, 10, 7], ['cn-ladder-groups']),
      tile('rank', [10, 17, 10, 7], ['cn-board-rank']),
      tile('speed', [20, 17, 10, 7], ['cn-speed-up', 'cn-speed-down']),
    ],
  ),
  builtIn(
    'cn-theme-moves',
    'live',
    () => t`题材异动`,
    () => t`题材梯队与资金承接：涨跌分布、情绪、资金，题材按涨停家数排，涨停一只一行带原因`,
    () => [
      MASTHEAD(),
      tile('breadth', [0, 2, 26, 8], ['cn-market-breadth']),
      tile('flow', [26, 2, 14, 8], ['cn-fund-flow']),
      tile('themes', [0, 10, 16, 14], ['cn-themes'], 'lead'),
      tile('feed', [16, 10, 24, 14], ['cn-limit-up-feed'], 'lead'),
    ],
  ),
  builtIn(
    'cn-fast',
    'live',
    () => t`快速涨跌`,
    () => t`四列并排：涨速、跌速、大单异动、盘中异动`,
    () => [
      tile('up', [0, 0, 10, 24], ['cn-speed-up'], 'lead'),
      tile('down', [10, 0, 10, 24], ['cn-speed-down'], 'lead'),
      tile('big', [20, 0, 10, 24], ['cn-big-orders']),
      tile('all', [30, 0, 10, 24], ['cn-market-changes']),
    ],
  ),
  builtIn(
    'cn-attention',
    'live',
    () => t`人气榜`,
    () => t`人气榜、飙升榜与题材热点并排`,
    () => [
      tile('popularity', [0, 0, 14, 24], ['cn-popularity'], 'lead'),
      tile('soaring', [14, 0, 13, 24], ['cn-soaring']),
      tile('themes', [27, 0, 13, 24], ['cn-themes']),
    ],
  ),
  builtIn(
    'cn-theme-map',
    'live',
    () => t`题材星图`,
    () => t`今天炒什么：概念云图、题材热点、板块排行、板块成分与最新涨停`,
    () => [
      tile('map', [0, 0, 24, 14], ['cn-concept-map', 'cn-sector-map'], 'lead'),
      tile('themes', [24, 0, 16, 14], ['cn-themes'], 'lead'),
      tile('rank', [0, 14, 16, 10], ['cn-sina-boards', 'cn-board-rank']),
      tile('members', [16, 14, 12, 10], ['cn-board-members']),
      tile('feed', [28, 14, 12, 10], ['cn-limit-up-feed']),
    ],
  ),
  builtIn(
    'cn-market-map',
    'live',
    () => t`大盘云图`,
    () => t`行业板块按市值铺满一屏、按涨跌着色，旁边是指数与涨跌结构`,
    () => [
      MASTHEAD(),
      tile('map', [0, 2, 30, 22], ['cn-sector-map', 'cn-concept-map'], 'lead'),
      tile('indices', [30, 2, 10, 11], ['cn-indices']),
      tile('breadth', [30, 13, 10, 11], ['cn-market-breadth']),
    ],
  ),
  builtIn(
    'cn-fund-flow-desk',
    'live',
    () => t`资金流向`,
    () => t`板块与个股的主力资金净流入`,
    () => [
      tile('boards', [0, 0, 20, 24], ['cn-fund-flow'], 'lead'),
      tile('stocks', [20, 0, 20, 24], ['cn-stock-flow'], 'lead'),
    ],
  ),
  // 盘中资金动向（复盘吧 Z103、TSP L16）：板块盘中轮动占上面一大格，下面板块与个股资金流排行（复盘吧那一页也是这三块）。
  builtIn(
    'cn-board-rotation-desk',
    'live',
    () => t`盘中资金动向`,
    () => t`板块盘中净流入曲线、切换走势与盘中板块榜，下面板块与个股资金流排行`,
    () => [
      tile('rotation', [0, 0, 40, 14], ['cn-board-rotation'], 'lead'),
      tile('boards', [0, 14, 20, 10], ['cn-fund-flow', 'cn-money-shift']),
      tile('stocks', [20, 14, 20, 10], ['cn-stock-flow']),
    ],
  ),
  builtIn(
    'cn-fear-greed-desk',
    'live',
    () => t`情绪恐贪`,
    () => t`恐贪读数与走势、涨跌结构与情绪走势`,
    // 恐贪指数整格竖排读数、走势与成分拆解（#2679），占左边一整列；右边上下是涨跌结构与情绪走势。
    () => [
      tile('fear', [0, 0, 20, 24], ['cn-fear-greed'], 'lead'),
      tile('breadth', [20, 0, 20, 12], ['cn-market-breadth']),
      tile('history', [20, 12, 20, 12], ['cn-sentiment-history', 'cn-similar-days']),
    ],
  ),
  // ---- 盘后复盘：盘后工作台、盘后总结明细表、复盘总览、A 股每日复盘、涨停与连板的几页、龙虎榜两页、情绪数据、区间与汇总、全球指数、多股同屏 ----
  builtIn(
    'cn-limit-up-review',
    'after',
    () => t`涨停复盘`,
    () => t`连板梯队、风口题材、涨停池与回封、涨停时间流带原因`,
    () => [
      MASTHEAD(),
      tile('ladder', [0, 2, 12, 22], ['cn-ladder-groups', 'cn-ladder-replay', 'cn-next-seal'], 'lead'),
      tile('themes', [12, 2, 12, 11], ['cn-themes']),
      tile('pool', [12, 13, 12, 11], ['cn-limit-pools', 'cn-resealed']),
      tile('feed', [24, 2, 16, 22], ['cn-limit-up-feed']),
    ],
  ),
  builtIn(
    'cn-dragon-tiger-desk',
    'after',
    () => t`龙虎榜`,
    () => t`当天龙虎榜按净买额排，点一只票看它的买卖席位`,
    () => [
      tile('list', [0, 0, 24, 24], ['cn-dragon-tiger'], 'lead'),
      tile('seats', [24, 0, 16, 24], ['cn-dragon-tiger-seats'], 'lead'),
    ],
  ),
  builtIn(
    'cn-sentiment-desk',
    'after',
    () => t`情绪数据`,
    () => t`情绪走势在上，今天的情绪、涨跌结构与昨日涨停今日在下`,
    () => [
      tile('history', [0, 0, 40, 12], ['cn-sentiment-history', 'cn-daily-digest', 'cn-similar-days'], 'lead'),
      tile('breadth', [0, 12, 27, 12], ['cn-market-breadth']),
      tile('prev', [27, 12, 13, 12], ['cn-limit-pools'], undefined, POOL('cn.prevLimitUp')),
    ],
  ),
  // 市场环境（TSP 对齐表 E01–E08，照 tick-stock-panel 的市场环境页，regime-tools.ts）：左列主图「环境走势」在上、阶段规律在下，右列总览在上、梯队五项在下（两列都铺满，不留空洞）。
  builtIn(
    'cn-regime-desk',
    'after',
    () => t`市场环境`,
    () => t`环境综合分与五档、情绪周期阶段、梯队五项，同档同阶段的日子之后怎么走`,
    () => [
      tile('trend', [0, 0, 27, 17], ['cn-regime-trend'], 'lead'),
      tile('phases', [0, 17, 27, 11], ['cn-regime-phases']),
      tile('overview', [27, 0, 13, 14], ['cn-market-regime']),
      tile('ladder', [27, 14, 13, 14], ['cn-regime-ladder']),
    ],
  ),
  builtIn(
    'cn-period',
    'after',
    () => t`区间与榜单`,
    () => t`多日区间涨跌排名，与今天的涨跌幅、成交额、换手榜`,
    () => [
      tile('period', [0, 0, 20, 24], ['cn-period-rank'], 'lead'),
      tile('movers', [20, 0, 10, 24], ['cn-gainers', 'cn-losers']),
      tile('active', [30, 0, 10, 24], ['cn-amount', 'cn-turnover']),
    ],
  ),
  builtIn(
    'cn-global',
    'after',
    () => t`全球与期货`,
    () => t`全球指数、隔夜外盘与国内期货`,
    () => [
      tile('global', [0, 0, 24, 24], ['cn-global-indices'], 'lead'),
      tile('overseas', [24, 0, 16, 12], ['cn-overseas']),
      tile('futures', [24, 12, 16, 12], ['cn-futures']),
    ],
  ),
  // ---- 题材研究：板块涨跌、题材板块模板 ----
  builtIn(
    'cn-sectors',
    'topic',
    () => t`板块涨跌`,
    () => t`板块排行、行业与概念云图、板块热度与板块成分`,
    () => [
      MASTHEAD(),
      tile('rank', [0, 2, 14, 22], ['cn-sina-boards', 'cn-board-rank'], 'lead'),
      tile('map', [14, 2, 26, 14], ['cn-sector-map', 'cn-concept-map']),
      tile('heat', [14, 16, 13, 8], ['cn-hot-boards']),
      tile('members', [27, 16, 13, 8], ['cn-board-members']),
    ],
  ),
  // ---- 选股分析：选股工具台、RPS 相对强度榜、恐慌指数、个股量化回测工具箱、历史牛股图鉴 ----
  builtIn(
    'cn-screen',
    'screen',
    () => t`选股分析`,
    () => t`选股公式、RPS 强度、百日新高，与今天的涨幅榜与成交额榜`,
    () => [
      // 选股公式（#2733）跟 RPS 强度同一格的两个页签：都是「今天哪些票入选」的整格件，要一屏的高。
      tile('rps', [0, 0, 20, 24], ['cn-rps', 'cn-formula-screen'], 'lead'),
      tile('bull', [20, 0, 20, 12], ['cn-bull-history', 'cn-new-high']),
      tile('movers', [20, 12, 20, 12], ['cn-quotes', 'cn-gainers', 'cn-amount']),
    ],
  ),
  // ---- 实用工具：养好基、ETF 跟踪与筛选 ----
  builtIn(
    'cn-funds',
    'tools',
    () => t`基金与 ETF`,
    () => t`场内 ETF 行情与场外基金的盘中估值`,
    () => [tile('etf', [0, 0, 24, 24], ['cn-etf'], 'lead'), tile('funds', [24, 0, 16, 24], ['cn-fund-estimate'])],
  ),
  // ---- 指数（#2661，对齐 tick-stock-panel 指数页 D17 与复盘吧分时 Z12）----
  // TSP 的指数页是左边核心指数、中间日 K、右边那天的分时（frontend/src/pages/Indices.tsx，51f0929）；我们照这个阅读顺序摆：
  // 左列指数表与那天的盘面读数（往日按存档回算的「当日盘面」在前，只有当天与存过的日子才有的「涨跌分布（按日）」叠在后面），头条带日 K 与分时（同 y 同 h），下面一整条是几只指数那天的涨跌幅对比。格子之间靠联动组的品种与交易日串起来。
  // 列宽在 1600 宽下估的：指数表四列要 10 列（400px），分时 12 列（480px）放得下一天 242 点，没有逐格实测。
  builtIn(
    'cn-index',
    'after',
    () => t`指数`,
    () => t`核心指数表和日 K：点日 K 某天看那天的分时与指数强弱对比，旁边是当天的涨跌家数和成交额`,
    () => [
      tile('list', [0, 0, 10, 11], ['cn-indices']),
      tile('daily', [10, 0, 18, 14], ['cn-index-daily'], 'lead'),
      tile('minute', [28, 0, 12, 14], ['cn-index-intraday'], 'lead'),
      tile('day', [0, 11, 10, 13], ['cn-index-day', 'cn-breadth-day']),
      tile('compare', [10, 14, 30, 10], ['cn-index-compare', 'cn-intraday']),
    ],
  ),
]

/**
 * 内置看板：每份的布局只有已接上数据源的格子。整份都没接上的（现在是「基金与 ETF」）不进这里，也就不进「从模板新建」，
 * 接上之后自己出现（#2271 第 1 条）。
 */
export const BUILT_IN_BOARDS: readonly BuiltInBoard[] = AUTHORED_BOARDS.filter((item) => item.board.tiles.length > 0)

/**
 * 这个看板（从内置模板来的）底下要写的「还没接上」：模板里写了、现在还没接上的块；看板里已经有的不算。
 * 数据接上后块换成真工具、编号从待接清单里消失，这里自然少一项；不存在存档里，不用迁移。
 */
export function boardWaiting(board: Board): string[] {
  const authored = AUTHORED_BOARDS.find((item) => item.id === board.preset)
  if (!authored) return []
  const present = new Set(boardTools(board))
  return authored.waiting.filter((id) => !present.has(id))
}

/** 第几页的页名：从内置分页模板来的用模板里的名字（跟着界面语言），别的叫「第 n 页」。 */
export function pageName(board: Board, index: number): string {
  const id = board.pages?.[index]?.id
  const found = BUILT_IN_BOARDS.find((item) => item.id === board.preset)?.pages?.find((page) => page.id === id)
  return found?.name ?? t`第 ${index + 1} 页`
}

/** 看板的名字：从内置看板来的用它的名字，别的叫「看板」。 */
export function boardName(board: Board): string {
  return BUILT_IN_BOARDS.find((item) => item.id === board.preset)?.name ?? t`看板`
}

/** 新开一个内置看板要写进分析面板的设置；没有这个编号返回 null。 */
export function builtInBoardSettings(id: string): Record<string, string> | null {
  const found = BUILT_IN_BOARDS.find((item) => item.id === id)
  return found ? { board: boardText(found.board), definition: '', params: '', views: '' } : null
}
