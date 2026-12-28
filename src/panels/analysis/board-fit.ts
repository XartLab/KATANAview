// SPDX-License-Identifier: AGPL-3.0-only
import {
  BOARD_COLS,
  BOARD_SCREEN_ROWS,
  boardScreenRows,
  BUILT_IN_BOARDS,
  regionOf,
  type Board,
  type BoardPlace,
} from '../../analysis/board'

// 看板跟着面板大小排（#1801，用户 2026-11-12「面板还得是支持自适应的，现在缩放面板已经炸了」）。
// 原先永远是 40 列 × 一屏的行数、按面板宽高等比拉伸：面板一窄，7 列的格子只剩一百多像素，表里的数被拦腰截断；
// 面板一矮，行高压到 16px，报头的字叠在一起、下面几格掉出看板。
//
// 现在照 layout.md「响应」一节的路子（窄了先合并、再堆叠）分三档，按面板自己的宽度（不看窗口）选：
// - full：存着的布局原样（40 列），可以编辑布局；
// - half：20 列，每格占的列数不变（相对宽度翻倍），按阅读顺序重新往下排，一行剩下的空给这一行最后一格；
// - stack：一列，按阅读顺序从上往下堆，每格高度照旧。
// 后两档是从存着的布局算出来的、只用来显示：不存、不能拖，回到够宽时还是原来的布局。
// 格子之间留缝的看板（#3124「盘前盘中盘后」），缝算在一行、一列里：行高是去掉缝以后的。
// 高度：一行最少 MIN_ROW_PX，放不下就在看板里上下滚动，不再把格子压扁或截掉。

/**
 * 一格最窄多少像素。看板里最窄的表在格子不到 250px 时只留三列（board.css 的 @container board-tile），三列是 4 个字的名字、
 * 「11,197.98」、「-1.68%」：2026-11-12 在综合看盘上实测，222px（1280 宽时的 7 列格）放得下，179px（1024 宽）把涨跌幅截成「-0」，
 * 取 210。报头不算：它窄了左右滚动。
 */
export const MIN_TILE_PX = 210

/** 一行最矮多少像素：看板里表格一行 22px（board.css 的紧凑表，e2e 量过），一行网格放得下一行数。 */
export const MIN_ROW_PX = 22

const HALF_COLS = BOARD_COLS / 2

export type BoardFitMode = 'full' | 'half' | 'stack'

export type BoardFit = {
  mode: BoardFitMode
  cols: number
  rowHeight: number
  places: BoardPlace[]
  /** 排出来比面板高，要上下滚动。 */
  scroll: boolean
}

/** 阅读顺序：先上后下，同一行先左后右。 */
const reading = (board: Board) => [...board.tiles].sort((a, b) => a.y - b.y || a.x - b.x)

/** 一份布局里最窄的一格（不算报头）占几列；没有别的格子时按整行算。 */
function narrowest(board: Board): number {
  const widths = board.tiles.filter((tile) => regionOf(tile) !== 'masthead').map((tile) => tile.w)
  return widths.length > 0 ? Math.min(...widths) : BOARD_COLS
}

/** 内置看板里最窄的一格占几列（现在是 7）。 */
const NARROWEST_BUILT_IN = Math.min(
  ...BUILT_IN_BOARDS.flatMap((item) =>
    (item.board.pages ?? [item.board]).map((page) => narrowest({ tiles: page.tiles })),
  ),
)

/**
 * 选哪一档：最窄的一格在这个宽度下够 MIN_TILE_PX 就原样；20 列下够就合并；都不够就堆叠。
 * 比内置看板最窄的格子还窄的，按内置的算：人自己在宽屏上拖窄的一格是他要的样子，不因为它把整块看板改排
 * （否则 1600 宽时拖窄一格，整块看板就合并成 20 列）。
 */
export function boardFitMode(board: Board, width: number): BoardFitMode {
  const w = Math.max(narrowest(board), NARROWEST_BUILT_IN)
  if ((width * w) / BOARD_COLS >= MIN_TILE_PX) return 'full'
  if ((width * Math.min(w, HALF_COLS)) / HALF_COLS >= MIN_TILE_PX) return 'half'
  return 'stack'
}

/** 20 列：按阅读顺序一行一行往下排；放不下就换行，一行剩下的列给这一行最后一格。 */
function halfPlaces(board: Board): BoardPlace[] {
  const places: BoardPlace[] = []
  let row: BoardPlace[] = []
  let x = 0
  let y = 0
  const close = () => {
    const last = row.at(-1)
    if (last) last.w += HALF_COLS - x
    y += Math.max(0, ...row.map((place) => place.h))
    places.push(...row)
    row = []
    x = 0
  }
  for (const tile of reading(board)) {
    const w = regionOf(tile) === 'masthead' ? HALF_COLS : Math.min(tile.w, HALF_COLS)
    if (x + w > HALF_COLS) close()
    row.push({ id: tile.id, x, y, w, h: tile.h })
    x += w
  }
  close()
  return places
}

/** 一列：按阅读顺序从上往下堆，高度照旧。 */
function stackPlaces(board: Board): BoardPlace[] {
  let y = 0
  return reading(board).map((tile) => {
    const place = { id: tile.id, x: 0, y, w: 1, h: tile.h }
    y += tile.h
    return place
  })
}

const rowsOf = (places: readonly BoardPlace[]) => Math.max(0, ...places.map((place) => place.y + place.h))

/** 按面板的宽高给看板排位置。宽或高是 0（还没量到）时照原布局、不滚动。gap 是格子之间（和四边）的缝，像素。 */
export function fitBoard(board: Board, width: number, height: number, gap = 0): BoardFit {
  const mode = width > 0 ? boardFitMode(board, width) : 'full'
  const places =
    mode === 'full'
      ? board.tiles.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
      : mode === 'half'
        ? halfPlaces(board)
        : stackPlaces(board)
  // 原布局：一屏的行数把面板高分匀（格子多了加行）；合并与堆叠：行高跟原布局一屏 24 行时一样，排得更长就滚动。
  const screenRows = mode === 'full' ? boardScreenRows(board) : BOARD_SCREEN_ROWS
  const share = (height - gap) / screenRows
  // 有缝时不取整：24 行各丢零点几像素，底下会露出一条空的。
  const pitch = Math.max(MIN_ROW_PX, height > 0 ? (gap > 0 ? share : Math.floor(share)) : MIN_ROW_PX)
  return {
    mode,
    cols: mode === 'full' ? BOARD_COLS : mode === 'half' ? HALF_COLS : 1,
    rowHeight: pitch - gap,
    places,
    // 半个像素以内是除不尽的零头，不算放不下。
    scroll: height > 0 && rowsOf(places) * pitch + gap > height + 0.5,
  }
}
