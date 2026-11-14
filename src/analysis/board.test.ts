// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  applyBoardAction,
  BOARD_SCREEN_ROWS,
  boardScreenRows,
  tileMinSize,
  isBoardPanel,
  BOARD_COLS,
  boardRows,
  boardText,
  boardTools,
  BUILT_IN_BOARDS,
  builtInBoardSettings,
  MAX_BOARD_CHARS,
  MAX_BOARD_TILES,
  MAX_TILE_TABS,
  parseBoard,
  type Board,
} from './board'
import { BUILT_IN_TOOLS, builtInToolSettings } from './tools'

const board = (): Board => ({
  tiles: [
    { id: 'a', x: 0, y: 0, w: 20, h: 6, tools: ['cn-indices'], active: 0 },
    { id: 'b', x: 20, y: 0, w: 20, h: 12, tools: ['cn-gainers', 'cn-losers'], active: 1 },
  ],
})

describe('parseBoard', () => {
  it('空串不是看板；写坏的也读不出来', () => {
    expect(parseBoard('')).toBeNull()
    expect(parseBoard(undefined)).toBeNull()
    expect(parseBoard('{')).toBeNull()
    expect(parseBoard('{"tiles":3}')).toBeNull()
  })

  it('读回写出去的布局', () => {
    expect(parseBoard(boardText(board()))).toEqual(board())
  })

  it('格子出了 40 列、没有工具、重名的整份不认', () => {
    const bad = (tile: object) => parseBoard(JSON.stringify({ tiles: [tile] }))
    expect(bad({ id: 'a', x: 30, y: 0, w: 20, h: 6, tools: ['cn-indices'] })).toBeNull()
    expect(bad({ id: 'a', x: 0, y: 0, w: 8, h: 6, tools: [] })).toBeNull()
    expect(bad({ id: 'a', x: 0, y: 0, w: 8, h: 0, tools: ['cn-indices'] })).toBeNull()
    const twin = { id: 'a', x: 0, y: 0, w: 8, h: 6, tools: ['cn-indices'] }
    expect(parseBoard(JSON.stringify({ tiles: [twin, twin] }))).toBeNull()
  })

  it('格子的分量：strip、main 留着，别的写法丢掉', () => {
    const one = (role: unknown) =>
      parseBoard(JSON.stringify({ tiles: [{ id: 'a', x: 0, y: 0, w: 8, h: 6, tools: ['x'], role }] }))?.tiles[0].role
    expect(one('strip')).toBe('strip')
    expect(one('main')).toBe('main')
    expect(one('huge')).toBeUndefined()
  })

  it('active 越界回到第一个页签；不属于这一格工具的输入值丢掉', () => {
    const parsed = parseBoard(
      JSON.stringify({
        tiles: [{ id: 'a', x: 0, y: 0, w: 8, h: 6, tools: ['x'], active: 4, params: { x: '{"n":1}', y: '{}' } }],
      }),
    )
    expect(parsed?.tiles[0]).toMatchObject({ active: 0, params: { x: '{"n":1}' } })
  })
})

describe('applyBoardAction', () => {
  it('切页签', () => {
    expect(applyBoardAction(board(), { type: 'activate', tile: 'b', index: 0 }).tiles[1].active).toBe(0)
    expect(applyBoardAction(board(), { type: 'activate', tile: 'b', index: 5 })).toEqual(board())
  })

  it('加一格：放进第一处空位，不压着别的格子', () => {
    const next = applyBoardAction(board(), { type: 'add', tool: 'cn-market-changes' })
    const added = next.tiles[2]
    expect(added).toMatchObject({ x: 0, y: 6, w: 8, h: 6, tools: ['cn-market-changes'], active: 0 })
    expect(new Set(next.tiles.map((item) => item.id)).size).toBe(3)
  })

  it('现有的行里没有空位就排到最下面另起一行', () => {
    const full: Board = { tiles: [{ id: 'a', x: 0, y: 0, w: BOARD_COLS, h: 6, tools: ['cn-indices'], active: 0 }] }
    const next = applyBoardAction(full, { type: 'add', tool: 'cn-market-changes' })
    expect(next.tiles[1]).toMatchObject({ x: 0, y: 6 })
    expect(boardRows(next)).toBe(12)
  })

  it('空看板的第一格在左上角', () => {
    expect(applyBoardAction({ tiles: [] }, { type: 'add', tool: 'cn-indices' }).tiles[0]).toMatchObject({ x: 0, y: 0 })
  })

  it('叠进一格当页签，并切到它；已经有的、满了的不加', () => {
    const next = applyBoardAction(board(), { type: 'add', tool: 'cn-amount', into: 'b' })
    expect(next.tiles[1]).toMatchObject({ tools: ['cn-gainers', 'cn-losers', 'cn-amount'], active: 2 })
    expect(applyBoardAction(board(), { type: 'add', tool: 'cn-losers', into: 'b' })).toEqual(board())
    const crowded: Board = {
      tiles: [
        {
          id: 'a',
          x: 0,
          y: 0,
          w: 8,
          h: 6,
          tools: Array.from({ length: MAX_TILE_TABS }, (_, index) => `t${index}`),
          active: 0,
        },
      ],
    }
    expect(applyBoardAction(crowded, { type: 'add', tool: 'more', into: 'a' })).toEqual(crowded)
  })

  it('格子到上限就不再加', () => {
    let many: Board = { tiles: [] }
    for (let index = 0; index < MAX_BOARD_TILES + 3; index += 1)
      many = applyBoardAction(many, { type: 'add', tool: 'cn-indices' })
    expect(many.tiles).toHaveLength(MAX_BOARD_TILES)
    expect(boardText(many).length).toBeLessThan(MAX_BOARD_CHARS)
  })

  it('关页签：当前页签往前收，那个工具的输入值一起丢；只剩一个时整格移除', () => {
    const withParams = applyBoardAction(board(), { type: 'params', tile: 'b', tool: 'cn-losers', params: '{"n":3}' })
    expect(withParams.tiles[1].params).toEqual({ 'cn-losers': '{"n":3}' })
    const closed = applyBoardAction(withParams, { type: 'close', tile: 'b', index: 1 })
    expect(closed.tiles[1]).toEqual({ id: 'b', x: 20, y: 0, w: 20, h: 12, tools: ['cn-gainers'], active: 0 })
    expect(applyBoardAction(board(), { type: 'close', tile: 'a', index: 0 }).tiles.map((item) => item.id)).toEqual([
      'b',
    ])
  })

  it('拖动、改大小：按网格给的位置摆；没列到的不动；一格都没变就是同一个对象', () => {
    const start = board()
    const next = applyBoardAction(start, { type: 'layout', items: [{ id: 'a', x: 0, y: 12, w: 30, h: 4 }] })
    expect(next.tiles[0]).toMatchObject({ id: 'a', x: 0, y: 12, w: 30, h: 4, tools: ['cn-indices'] })
    expect(next.tiles[1]).toBe(start.tiles[1])
    const same = applyBoardAction(start, {
      type: 'layout',
      items: start.tiles.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
    })
    expect(same).toBe(start)
  })

  it('网格给的位置出了界就整份不用', () => {
    const start = board()
    for (const item of [
      { id: 'a', x: 30, y: 0, w: 20, h: 6 },
      { id: 'a', x: 0.5, y: 0, w: 20, h: 6 },
      { id: 'a', x: 0, y: 0, w: 20, h: 0 },
      { id: 'a', x: 0, y: 200, w: 20, h: 6 },
    ])
      expect(applyBoardAction(start, { type: 'layout', items: [item] })).toBe(start)
  })

  it('一屏至少按 24 行分；格子排到 24 行以下才加行；最小尺寸状态条与普通格不同', () => {
    expect(boardScreenRows(board())).toBe(BOARD_SCREEN_ROWS)
    const tall = applyBoardAction(board(), { type: 'layout', items: [{ id: 'a', x: 0, y: 20, w: 20, h: 10 }] })
    expect(boardScreenRows(tall)).toBe(30)
    expect(tileMinSize({ ...board().tiles[0], role: 'strip' })).toEqual({ w: 8, h: 2 })
    expect(tileMinSize(board().tiles[0])).toEqual({ w: 4, h: 3 })
  })

  it('移除一格', () => {
    expect(applyBoardAction(board(), { type: 'remove', tile: 'a' }).tiles.map((item) => item.id)).toEqual(['b'])
  })
})

describe('isBoardPanel', () => {
  it('有布局、没给定义才是看板', () => {
    const text = boardText(board())
    expect(isBoardPanel({ board: text, definition: '' })).toBe(true)
    expect(isBoardPanel({ board: '', definition: '' })).toBe(false)
    expect(isBoardPanel({})).toBe(false)
  })

  it('给了定义就不是看板：布局是从默认模板继承来的也不算', () => {
    expect(isBoardPanel({ board: boardText(board()), definition: '{"components":[]}' })).toBe(false)
  })

  it('显式选一份内置工具会清掉继承来的布局', () => {
    const inherited = { board: boardText(board()), definition: '', tool: 'cn-indices' }
    expect(isBoardPanel({ ...inherited, ...builtInToolSettings('cn-gainers') })).toBe(false)
  })
})

describe('内置看板', () => {
  it('每一份都读得回来、格子互不重叠、用到的工具都是内置的', () => {
    const known = new Set(BUILT_IN_TOOLS.map((tool) => tool.id))
    for (const item of BUILT_IN_BOARDS) {
      const parsed = parseBoard(builtInBoardSettings(item.id)?.board)
      expect(parsed).toEqual(item.board)
      for (const tool of boardTools(item.board)) expect(known.has(tool)).toBe(true)
      const cells = new Set<string>()
      for (const tile of item.board.tiles)
        for (let x = tile.x; x < tile.x + tile.w; x += 1)
          for (let y = tile.y; y < tile.y + tile.h; y += 1) {
            expect(cells.has(`${x},${y}`)).toBe(false)
            cells.add(`${x},${y}`)
          }
      // 内置看板铺满 40 列 × 24 行，没有空洞。
      expect(cells.size).toBe(BOARD_COLS * boardRows(item.board))
    }
  })

  it('没有的编号不给设置', () => {
    expect(builtInBoardSettings('nope')).toBeNull()
  })
})
