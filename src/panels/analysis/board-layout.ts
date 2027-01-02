// SPDX-License-Identifier: AGPL-3.0-only
import {
  applyBoardAction,
  BOARD_COLS,
  BOARD_SCREEN_ROWS,
  BUILT_IN_BOARDS,
  regionOf,
  tileMinSize,
  type Board,
  type BoardPlace,
  type BoardTile,
} from '../../analysis/board'

/** 只借模板的位置，用户加减过格子时不能拿整页覆盖。 */
export function templateLayout(board: Board): Board | null {
  const preset = BUILT_IN_BOARDS.find((entry) => entry.id === board.preset)?.board
  const page = board.pages?.[board.page ?? 0]
  const tiles = page ? preset?.pages?.find((item) => item.id === page.id)?.tiles : preset?.tiles
  if (
    !tiles ||
    tiles.length !== board.tiles.length ||
    !tiles.every((item) => board.tiles.some((t) => t.id === item.id))
  )
    return null
  return applyBoardAction(board, { type: 'layout', items: tiles })
}

/** 按阅读顺序排当前页。报头占顶行，边栏靠右，头条同高（ADR 0059）。 */
export function columnLayout(board: Board, columns: number): Board | null {
  const ordered = [...board.tiles].sort((a, b) => a.y - b.y || a.x - b.x)
  const mast = ordered.filter((tile) => regionOf(tile) === 'masthead')
  const rail = ordered.filter((tile) => regionOf(tile) === 'rail')
  const lead = ordered.filter((tile) => regionOf(tile) === 'lead')
  const body = [...lead, ...ordered.filter((tile) => regionOf(tile) === 'secondary')]
  const count = columns - (rail.length ? 1 : 0)
  if (count < 1 || count > body.length || count < lead.length) return null
  const rows = Math.ceil(body.length / count)
  const top = Math.max(0, ...mast.map((tile) => tile.h))
  const height = Math.max(BOARD_SCREEN_ROWS - top, rows * tileMinSize(body[0]).h, rail.length * tileMinSize(body[0]).h)
  const width = rail.length ? BOARD_COLS - Math.round(BOARD_COLS / columns) : BOARD_COLS
  const items: BoardPlace[] = []
  const place = (tiles: BoardTile[], x: number, w: number, row: number, total: number) => {
    const y = Math.floor((height * row) / total)
    const h = Math.floor((height * (row + 1)) / total) - y
    tiles.forEach(({ id }, i) => {
      const left = Math.floor((w * i) / tiles.length)
      items.push({ id, x: x + left, y: top + y, w: Math.floor((w * (i + 1)) / tiles.length) - left, h })
    })
  }
  for (let i = 0; i < rows; i++) place(body.slice(i * count, (i + 1) * count), 0, width, i, rows)
  rail.forEach((tile, i) => place([tile], width, BOARD_COLS - width, i, rail.length))
  return applyBoardAction(board, { type: 'layout', items })
}
