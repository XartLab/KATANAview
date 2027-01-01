// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BOARD_COLS, regionOf, type Board, type BoardPlace } from '../../analysis/board'
import { boardFitMode, fitBoard, MIN_ROW_PX, MIN_TILE_PX } from './board-fit'

// 八格的一页：整宽报头加七格，最窄 11 列。排法自己写在这里，内置看板改版不牵动这份测试。
const PLACES = [
  ['masthead', 0, 0, 40, 3],
  ['money', 0, 3, 11, 8],
  ['themes', 11, 3, 18, 8],
  ['ladder', 29, 3, 11, 14],
  ['seal', 0, 11, 18, 13],
  ['moves', 18, 11, 11, 6],
  ['broken', 18, 17, 11, 7],
  ['volume', 29, 17, 11, 7],
] as const
const live: Board = {
  tiles: PLACES.map(([id, x, y, w, h]) => ({
    id,
    x,
    y,
    w,
    h,
    tools: ['cn-news'],
    active: 0,
    ...(id === 'masthead' ? { region: 'masthead' as const } : {}),
  })),
}

/** 两格有没有重叠。 */
const overlap = (a: BoardPlace, b: BoardPlace) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function expectTiled(places: readonly BoardPlace[], cols: number) {
  for (const place of places) {
    expect(place.x).toBeGreaterThanOrEqual(0)
    expect(place.x + place.w).toBeLessThanOrEqual(cols)
  }
  for (const [i, a] of places.entries())
    for (const b of places.slice(i + 1)) expect(overlap(a, b), `${a.id}/${b.id}`).toBe(false)
}

describe('看板跟着面板大小排（#1801）', () => {
  it('够宽时原样：40 列、位置不动，一屏的行把面板高分匀', () => {
    const fit = fitBoard(live, 1600, 768)
    expect(fit.mode).toBe('full')
    expect(fit.cols).toBe(BOARD_COLS)
    expect(fit.places).toEqual(live.tiles.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })))
    expect(fit.rowHeight).toBe(32)
    expect(fit.scroll).toBe(false)
  })

  it('选哪一档只看最窄的一格在这个宽度下够不够 MIN_TILE_PX（报头不算）', () => {
    // 「盘前盘中盘后」盘中页最窄的格子 11 列：40 列下要 210×40/11 = 764px，20 列下要 210×20/11 = 382px。
    expect(boardFitMode(live, 764)).toBe('full')
    expect(boardFitMode(live, 763)).toBe('half')
    expect(boardFitMode(live, 382)).toBe('half')
    expect(boardFitMode(live, 381)).toBe('stack')
    for (const width of [763, 700, 600]) {
      const fit = fitBoard(live, width, 600)
      const narrow = Math.min(...fit.places.map((place) => place.w))
      expect((width * narrow) / fit.cols).toBeGreaterThanOrEqual(MIN_TILE_PX)
    }
  })

  it('合并成 20 列：每格还在、不重叠、不出界，按阅读顺序往下排，每行铺满', () => {
    const fit = fitBoard(live, 700, 654)
    expect(fit.mode).toBe('half')
    expect(fit.cols).toBe(20)
    expect(fit.places.map((place) => place.id).sort()).toEqual(live.tiles.map((tile) => tile.id).sort())
    expectTiled(fit.places, 20)
    const widths = new Map<number, number>()
    for (const place of fit.places) widths.set(place.y, (widths.get(place.y) ?? 0) + place.w)
    for (const width of widths.values()) expect(width).toBe(20)
    // 报头还在最上面、占满一行。
    const masthead = live.tiles.find((tile) => regionOf(tile) === 'masthead')!
    expect(fit.places.find((place) => place.id === masthead.id)).toMatchObject({ x: 0, y: 0, w: 20 })
  })

  it('堆成一列：按阅读顺序，高度照旧，一个接一个', () => {
    const fit = fitBoard(live, 370, 700)
    expect(fit.mode).toBe('stack')
    expect(fit.cols).toBe(1)
    const ordered = [...live.tiles].sort((a, b) => a.y - b.y || a.x - b.x)
    expect(fit.places.map((place) => place.id)).toEqual(ordered.map((tile) => tile.id))
    let y = 0
    for (const [i, place] of fit.places.entries()) {
      expect(place).toMatchObject({ x: 0, w: 1, y, h: ordered[i].h })
      y += place.h
    }
    expect(fit.scroll).toBe(true)
  })

  it('面板矮了行高不压到 MIN_ROW_PX 以下，放不下就滚动', () => {
    const fit = fitBoard(live, 1600, 406)
    expect(fit.mode).toBe('full')
    expect(fit.rowHeight).toBe(MIN_ROW_PX)
    expect(fit.scroll).toBe(true)
  })

  it('还没量到大小时照原布局', () => {
    const fit = fitBoard(live, 0, 0)
    expect(fit.mode).toBe('full')
    expect(fit.scroll).toBe(false)
  })

  it('人在宽屏上拖窄的一格不让整块看板改排：比内置最窄的还窄的按内置最窄的算', () => {
    const narrowed: Board = {
      tiles: live.tiles.map((tile) => (regionOf(tile) === 'masthead' ? tile : { ...tile, w: Math.min(tile.w, 4) })),
    }
    expect(boardFitMode(narrowed, 1600)).toBe('full')
    expect(boardFitMode(narrowed, 763)).toBe('half')
  })

  it('只有报头的看板按整行算，不会因为它窄而堆叠', () => {
    const board: Board = {
      tiles: [{ id: 's', x: 0, y: 0, w: 40, h: 2, tools: ['cn-market-strip'], active: 0, region: 'masthead' }],
    }
    expect(boardFitMode(board, 300)).toBe('full')
  })
})
