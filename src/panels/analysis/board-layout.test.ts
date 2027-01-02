// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import {
  BOARD_COLS,
  BUILT_IN_BOARDS,
  boardText,
  checkBoard,
  parseBoard,
  syncPages,
  tileMinSize,
} from '../../analysis/board'
import { columnLayout, templateLayout } from './board-layout'

it('各内置看板换列后格子不相交，报头、头条和边栏保留位置约束', () => {
  for (const { board } of BUILT_IN_BOARDS) {
    for (const { tiles } of board.pages ?? [board]) {
      for (const columns of [2, 3, 4]) {
        const next = columnLayout({ tiles }, columns)
        if (!next) continue
        expect(checkBoard(next)).toEqual([])
        expect(columnLayout(next, columns)).toBe(next)
        for (const [i, tile] of next.tiles.entries()) {
          const { x, y, w, h } = tile
          expect(x + w).toBeLessThanOrEqual(BOARD_COLS)
          expect(w).toBeGreaterThanOrEqual(tileMinSize(tile).w)
          expect(h).toBeGreaterThanOrEqual(tileMinSize(tile).h)
          for (const other of next.tiles.slice(i + 1)) {
            expect(x + w <= other.x || other.x + other.w <= x || y + h <= other.y || other.y + other.h <= y).toBe(true)
          }
        }
      }
    }
  }
})

it('盘前切换列数再恢复只动本页的位置，保留当前页签和其他页', () => {
  const source = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
  const tiles = source.pages![0].tiles.map((tile) => ({ ...tile, active: tile.tools.length - 1 }))
  const board = { ...source, tiles, page: 0 }
  for (const columns of [2, 3, 4]) {
    const next = columnLayout(board, columns)!
    expect(new Set(next.tiles.filter((tile) => tile.y === 0).map((tile) => tile.x)).size).toBe(columns)
    const saved = parseBoard(boardText(next))!
    expect(saved.pages!.slice(1)).toEqual(board.pages!.slice(1))
    expect(templateLayout(saved)?.tiles).toEqual(tiles)
  }
  expect(templateLayout(syncPages({ ...board, tiles: tiles.slice(1) }))).toBeNull()
})
