// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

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
   * 这一格在看板里的分量（用户 2026-11-11「先重做总览层级」：十格一样重，不知道先看哪）：
   * strip 是顶上的状态条，不带格头；main 是主区，格头用正文的字重；不写是普通格，格头是小一号的灰字。
   */
  role?: 'strip' | 'main'
}
/** preset：从哪份内置看板来的（名字按它取，跟着界面语言走）；用户改过布局也留着。 */
export type Board = { preset?: string; tiles: BoardTile[] }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= MAX_ID

function parseTile(value: unknown): BoardTile | null {
  if (!isRecord(value) || !isId(value.id)) return null
  const { x, y, w, h, tools, active, params, role } = value
  if (!isInt(x, 0, BOARD_COLS - 1) || !isInt(w, 1, BOARD_COLS) || x + w > BOARD_COLS) return null
  if (!isInt(y, 0, MAX_ROWS - 1) || !isInt(h, 1, MAX_ROWS) || y + h > MAX_ROWS) return null
  if (!Array.isArray(tools) || tools.length < 1 || tools.length > MAX_TILE_TABS || !tools.every(isId)) return null
  const saved: Record<string, string> = {}
  if (isRecord(params))
    for (const [key, text] of Object.entries(params))
      if (typeof text === 'string' && tools.includes(key)) saved[key] = text
  return {
    id: value.id,
    x,
    y,
    w,
    h,
    tools: tools as string[],
    active: isInt(active, 0, tools.length - 1) ? active : 0,
    ...(Object.keys(saved).length > 0 ? { params: saved } : {}),
    ...(role === 'strip' || role === 'main' ? { role } : {}),
  }
}

/** 读面板设置里的布局文本。空串是「这个面板不是看板」，返回 null；写坏了（不是这种形状、格子重名）也返回 null，由面板照实说。 */
export function parseBoard(text: unknown): Board | null {
  if (typeof text !== 'string' || text === '') return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw) || !Array.isArray(raw.tiles) || raw.tiles.length > MAX_BOARD_TILES) return null
  const tiles: BoardTile[] = []
  const seen = new Set<string>()
  for (const item of raw.tiles) {
    const tile = parseTile(item)
    if (!tile || seen.has(tile.id)) return null
    seen.add(tile.id)
    tiles.push(tile)
  }
  return { ...(isId(raw.preset) ? { preset: raw.preset } : {}), tiles }
}

export const boardText = (board: Board): string => JSON.stringify(board)

/** 网格有几行：最靠下的那一格的底边；空看板按 1 行。 */
export const boardRows = (board: Board): number =>
  board.tiles.reduce((rows, tile) => Math.max(rows, tile.y + tile.h), 1)

/** 新加的一格的大小：8 列 6 行，是旧的内置「A 股盘面」里榜单那一格的大小（一格能露出约 8 行）。 */
const NEW_W = 8
const NEW_H = 6

const overlaps = (tile: BoardTile, x: number, y: number, w: number, h: number): boolean =>
  x < tile.x + tile.w && tile.x < x + w && y < tile.y + tile.h && tile.y < y + h

/** 新格子放哪：从上到下、从左到右找第一处不压着别的格子的空位；现有的行里没有就排到最下面另起一行。 */
function freeSlot(board: Board): { x: number; y: number } {
  const rows = board.tiles.length > 0 ? boardRows(board) : 0
  for (let y = 0; y + NEW_H <= rows; y += 1)
    for (let x = 0; x + NEW_W <= BOARD_COLS; x += 1)
      if (!board.tiles.some((tile) => overlaps(tile, x, y, NEW_W, NEW_H))) return { x, y }
  return { x: 0, y: rows }
}

function freshId(board: Board): string {
  const taken = new Set(board.tiles.map((tile) => tile.id))
  let n = board.tiles.length + 1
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
 * 一格最小多大：再小里面的表就读不了。普通格 4 列 3 行（1600 宽时约 160×96px，放得下名字加一个数、三行）；状态条 8 列 2 行。
 * 待定：是照 1600×900 估的，没有逐个工具量过。
 */
export const tileMinSize = (tile: BoardTile): { w: number; h: number } =>
  tile.role === 'strip' ? { w: 8, h: 2 } : { w: 4, h: 3 }

export type BoardAction =
  /** 切到这一格的第几个页签。 */
  | { type: 'activate'; tile: string; index: number }
  /** 加一个工具：给了 into 就叠进那一格当页签，没给就新开一格。 */
  | { type: 'add'; tool: string; into?: string }
  /** 关掉这一格的第几个页签；只剩一个时整格移除。 */
  | { type: 'close'; tile: string; index: number }
  /** 整格移除。 */
  | { type: 'remove'; tile: string }
  /** 拖动、改大小之后各格的新位置与大小（网格算好、互不重叠的一整份）；没列到的格子不动。 */
  | { type: 'layout'; items: readonly BoardPlace[] }
  /** 记下这一格某个工具的输入值。 */
  | { type: 'params'; tile: string; tool: string; params: string }

/** 改布局；改不了（没有那一格、格子满了、页签满了、那个工具这一格已经有了）原样返回。 */
export function applyBoardAction(board: Board, action: BoardAction): Board {
  const patch = (id: string, change: (tile: BoardTile) => BoardTile): Board => ({
    ...board,
    tiles: board.tiles.map((tile) => (tile.id === id ? change(tile) : tile)),
  })
  const find = (id: string) => board.tiles.find((tile) => tile.id === id)
  switch (action.type) {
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
      const slot = freeSlot(board)
      if (slot.y + NEW_H > MAX_ROWS) return board
      return {
        ...board,
        tiles: [...board.tiles, { id: freshId(board), ...slot, w: NEW_W, h: NEW_H, tools: [action.tool], active: 0 }],
      }
    }
    case 'close': {
      const tile = find(action.tile)
      if (!tile || !isInt(action.index, 0, tile.tools.length - 1)) return board
      if (tile.tools.length === 1) return { ...board, tiles: board.tiles.filter((item) => item.id !== action.tile) }
      const closed = tile.tools[action.index]
      const tools = tile.tools.filter((_, index) => index !== action.index)
      const params = Object.fromEntries(Object.entries(tile.params ?? {}).filter(([key]) => key !== closed))
      const { params: _dropped, ...rest } = tile
      return patch(action.tile, () => ({
        ...rest,
        tools,
        active: Math.min(tile.active > action.index ? tile.active - 1 : tile.active, tools.length - 1),
        ...(Object.keys(params).length > 0 ? { params } : {}),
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
  }
}

/**
 * 这个分析面板是不是看板：有布局、而且没有给定义。给了定义（Agent 交的工具、「打开原表」）就是要看那份定义，
 * 布局是从默认模板继承来的也不算（审查意见，#1773）。布局写坏了也算看板：面板照实说读不出来。
 */
export const isBoardPanel = (settings: { board?: unknown; definition?: unknown }): boolean =>
  typeof settings.board === 'string' && settings.board !== '' && !settings.definition

/** 看板里用到的工具编号（不重复）。 */
export const boardTools = (board: Board): string[] => [...new Set(board.tiles.flatMap((tile) => tile.tools))]

export type BuiltInBoard = { id: string; name: string; description: string; board: Board }

const tile = (
  id: string,
  at: readonly [x: number, y: number, w: number, h: number],
  tools: string[],
  role?: BoardTile['role'],
): BoardTile => ({ id, x: at[0], y: at[1], w: at[2], h: at[3], tools, active: 0, ...(role ? { role } : {}) })

// A 股盘中（#1801，取代 #782 的「A 股盘面」）：模块照复盘吧看盘工作台的十四格（84x.cn/t/live-desk，2026-11-12 读），一屏 24 行。
//   最上面两行是市场全景：一排大号的数，先回答「今天盘面怎么样」。
//   上一排：情绪、涨跌结构、题材（叠板块排行、资金流向、人气榜）、连板梯队；右边一条从上到下是最新涨停（叠龙虎榜、大盘直播）。
//   下一排：指数（叠分时）、炸板与回封、亏钱效应（跌停、炸板回落）、短时异动（涨速、跌速、全部异动）。
// 复盘吧那一页是十四格往下滚；我们要一屏，相关的格叠成页签（它的「编辑布局」也能叠页签）。还没接数据源的四格（资金流向、人气榜、分时、
// 大盘直播）照实写缺什么，放在页签的后面。列宽照 1600×900 估：放表的格 9 列（约 350px，四列字），读数格 7 列；没有实测。
const cnLive = (): Board => ({
  preset: 'cn-live',
  tiles: [
    tile('strip', [0, 0, 40, 2], ['cn-market-strip'], 'strip'),
    tile('sentiment', [0, 2, 7, 11], ['cn-sentiment']),
    tile('breadth', [7, 2, 7, 11], ['cn-breadth']),
    tile('themes', [14, 2, 9, 11], ['cn-themes', 'cn-board-rank', 'cn-fund-flow', 'cn-popularity'], 'main'),
    tile('ladder', [23, 2, 9, 11], ['cn-ladder'], 'main'),
    tile('limitUp', [32, 2, 8, 22], ['cn-limit-up-feed', 'cn-dragon-tiger', 'cn-news']),
    tile('indices', [0, 13, 7, 11], ['cn-indices', 'cn-intraday']),
    tile('broken', [7, 13, 7, 11], ['cn-broken-open', 'cn-resealed']),
    tile('loss', [14, 13, 9, 11], ['cn-limit-down', 'cn-broken-drop']),
    tile('speed', [23, 13, 9, 11], ['cn-speed-up', 'cn-speed-down', 'cn-changes']),
  ],
})

export const BUILT_IN_BOARDS: readonly BuiltInBoard[] = [
  {
    id: 'cn-live',
    get name() {
      return t`A 股盘中`
    },
    get description() {
      return t`盘中一屏：市场全景、情绪、涨跌结构、题材与板块、连板梯队、最新涨停与龙虎榜、炸板回封、亏钱效应、短时异动`
    },
    get board() {
      return cnLive()
    },
  },
]

/** 看板的名字：从内置看板来的用它的名字，别的叫「看板」。 */
export function boardName(board: Board): string {
  return BUILT_IN_BOARDS.find((item) => item.id === board.preset)?.name ?? t`看板`
}

/** 新开一个内置看板要写进分析面板的设置；没有这个编号返回 null。 */
export function builtInBoardSettings(id: string): Record<string, string> | null {
  const found = BUILT_IN_BOARDS.find((item) => item.id === id)
  return found ? { board: boardText(found.board), definition: '', params: '' } : null
}
