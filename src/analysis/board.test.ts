// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import {
  allTiles,
  applyBoardAction,
  AUTHORED_BOARDS,
  boardWaiting,
  liveTiles,
  BOARD_SCREEN_ROWS,
  boardScreenRows,
  tileMinSize,
  isBoardPanel,
  BOARD_COLS,
  boardRows,
  boardText,
  boardTools,
  isAshareBoard,
  checkBoard,
  readBoard,
  regionOf,
  REGION_EMPHASIS,
  BOARD_REGIONS,
  BUILT_IN_BOARDS,
  builtInBoardSettings,
  MAX_BOARD_CHARS,
  MAX_BOARD_TILES,
  MAX_TILE_TABS,
  pageName,
  pageView,
  parseBoard,
  syncPages,
  MAX_BOARD_PAGES,
  type Board,
} from './board'
import { BUILT_IN_TOOLS, builtInToolSettings } from './tools'

beforeAll(() => activateLocale('zh-CN'))

/** 一份工具定义里所有 field 调用读的列名（深度遍历，不管嵌在 transform 的输入还是部件属性里）。 */
function fieldsRead(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) fieldsRead(item, out)
  else if (typeof value === 'object' && value !== null) {
    const node = value as Record<string, unknown>
    const args = node.args as { column?: unknown } | undefined
    if (node['@call'] === 'field' && typeof args?.column === 'string') out.add(args.column)
    for (const child of Object.values(node)) fieldsRead(child, out)
  }
  return out
}

/** 「盘前盘中盘后」的盘中一页：原来的「综合看盘」。 */
const livePage = (): Board => pageView(BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board, 'live')!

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

  it('格子的区域：四种留着，不写与别的写法都是次级；旧存档的 role 直接丢', () => {
    const one = (extra: object, at = { x: 0, y: 0, w: 8, h: 6 }) =>
      parseBoard(JSON.stringify({ tiles: [{ id: 'a', ...at, tools: ['x'], ...extra }] }))?.tiles[0]
    expect(one({ region: 'masthead' })?.region).toBe('masthead')
    expect(one({ region: 'lead' })?.region).toBe('lead')
    expect(one({ region: 'rail' }, { x: 32, y: 0, w: 8, h: 6 })?.region).toBe('rail')
    expect(regionOf(one({ region: 'secondary' })!)).toBe('secondary')
    expect(regionOf(one({})!)).toBe('secondary')
    expect(regionOf(one({ region: 'huge' })!)).toBe('secondary')
    const old = one({ role: 'strip' })!
    expect(regionOf(old)).toBe('secondary')
    expect('role' in old).toBe(false)
  })

  it('active 越界回到第一个页签；不属于这一格工具的输入值丢掉', () => {
    const parsed = parseBoard(
      JSON.stringify({
        tiles: [{ id: 'a', x: 0, y: 0, w: 8, h: 6, tools: ['x'], active: 4, params: { x: '{"n":1}', y: '{}' } }],
      }),
    )
    expect(parsed?.tiles[0]).toMatchObject({ active: 0, params: { x: '{"n":1}' } })
  })

  it('换画法（views）：这一格里工具的留着，不是这一格工具的、不是组件名写法的丢掉', () => {
    const parsed = parseBoard(
      JSON.stringify({
        tiles: [
          {
            id: 'a',
            x: 0,
            y: 0,
            w: 8,
            h: 6,
            tools: ['cn-limit-pools', 'cn-news'],
            views: { 'cn-limit-pools': 'BarList', other: 'Table', 'cn-news': 3, 'cn-news ': 'Timeline' },
          },
        ],
      }),
    )
    expect(parsed?.tiles[0].views).toEqual({ 'cn-limit-pools': 'BarList' })
    const none = parseBoard(JSON.stringify({ tiles: [{ id: 'a', x: 0, y: 0, w: 8, h: 6, tools: ['x'], views: {} }] }))
    expect('views' in none!.tiles[0]).toBe(false)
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

  it('换画法：存进这一格的 views；选回默认（null）就删掉这一项，没有了连 views 都不留；没变就是同一个对象', () => {
    const start = board()
    const tool = start.tiles[1].tools[0]
    const chosen = applyBoardAction(start, { type: 'view', tile: 'b', tool, view: 'BarList' })
    expect(chosen.tiles[1].views).toEqual({ [tool]: 'BarList' })
    expect(chosen.tiles[0]).toBe(start.tiles[0])
    const other = start.tiles[1].tools[1]
    const both = applyBoardAction(chosen, { type: 'view', tile: 'b', tool: other, view: 'Treemap' })
    expect(both.tiles[1].views).toEqual({ [tool]: 'BarList', [other]: 'Treemap' })
    expect(applyBoardAction(both, { type: 'view', tile: 'b', tool, view: 'BarList' })).toBe(both)
    const back = applyBoardAction(chosen, { type: 'view', tile: 'b', tool, view: null })
    expect('views' in back.tiles[1]).toBe(false)
    expect(applyBoardAction(start, { type: 'view', tile: 'b', tool, view: null })).toBe(start)
    // 没有这一格、这一格没有这个工具、组件名写得不对：原样。
    expect(applyBoardAction(start, { type: 'view', tile: 'zz', tool, view: 'BarList' })).toBe(start)
    expect(applyBoardAction(start, { type: 'view', tile: 'b', tool: 'nope', view: 'BarList' })).toBe(start)
    expect(applyBoardAction(start, { type: 'view', tile: 'b', tool, view: '' })).toBe(start)
    // 存进布局文本再读出来还在。
    expect(parseBoard(boardText(both))?.tiles[1].views).toEqual({ [tool]: 'BarList', [other]: 'Treemap' })
  })

  it('关页签：那个工具换的画法一起丢', () => {
    const start = board()
    const [first, second] = start.tiles[1].tools
    const set = applyBoardAction(applyBoardAction(start, { type: 'view', tile: 'b', tool: first, view: 'BarList' }), {
      type: 'view',
      tile: 'b',
      tool: second,
      view: 'Treemap',
    })
    const closed = applyBoardAction(set, { type: 'close', tile: 'b', index: 1 })
    expect(closed.tiles[1].views).toEqual({ [first]: 'BarList' })
    const closedFirst = applyBoardAction(
      applyBoardAction(start, { type: 'view', tile: 'b', tool: second, view: 'Treemap' }),
      { type: 'close', tile: 'b', index: 1 },
    )
    expect('views' in closedFirst.tiles[1]).toBe(false)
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

  it('一屏至少按 24 行分；格子排到 24 行以下才加行；最小尺寸报头与普通格不同', () => {
    expect(boardScreenRows(board())).toBe(BOARD_SCREEN_ROWS)
    const tall = applyBoardAction(board(), { type: 'layout', items: [{ id: 'a', x: 0, y: 20, w: 20, h: 10 }] })
    expect(boardScreenRows(tall)).toBe(30)
    expect(tileMinSize({ ...board().tiles[0], region: 'masthead' })).toEqual({ w: 8, h: 2 })
    expect(tileMinSize(board().tiles[0])).toEqual({ w: 4, h: 3 })
  })

  it('移除一格', () => {
    expect(applyBoardAction(board(), { type: 'remove', tile: 'a' }).tiles.map((item) => item.id)).toEqual(['b'])
  })
})

// 决策记录 0059：区域跟位置要对得上，对不上的降成次级并报原因。
describe('看板区域', () => {
  const at = (id: string, x: number, y: number, w: number, h: number, region?: string) => ({
    id,
    x,
    y,
    w,
    h,
    tools: ['cn-indices'],
    active: 0,
    ...(region ? { region } : {}),
  })
  const read = (...tiles: object[]) => readBoard(JSON.stringify({ tiles }))!
  const regionsOf = (result: ReturnType<typeof read>) => result.board.tiles.map((tile) => regionOf(tile))

  it('合规则的区域原样留着，没有报错', () => {
    const result = read(
      at('m', 0, 0, 40, 2, 'masthead'),
      at('a', 0, 2, 12, 10, 'lead'),
      at('b', 12, 2, 12, 10, 'lead'),
      at('c', 0, 12, 24, 12),
      at('r', 32, 2, 8, 22, 'rail'),
    )
    expect(result.problems).toEqual([])
    expect(regionsOf(result)).toEqual(['masthead', 'lead', 'lead', 'secondary', 'rail'])
  })

  it('报头只能在第 0 行：不在的降成次级并报原因', () => {
    const result = read(at('m', 0, 2, 40, 2, 'masthead'))
    expect(regionsOf(result)).toEqual(['secondary'])
    expect(result.problems).toMatchObject([{ tile: 'm', region: 'masthead' }])
  })

  it('头条只有一个带：同 y 同 h 的并排算一个带，别的头条降成次级，以阅读顺序里第一个为准', () => {
    const result = read(
      at('a', 0, 2, 12, 10, 'lead'),
      at('b', 12, 2, 12, 10, 'lead'),
      at('c', 0, 12, 12, 10, 'lead'),
      at('d', 12, 12, 12, 8, 'lead'),
    )
    expect(regionsOf(result)).toEqual(['lead', 'lead', 'secondary', 'secondary'])
    expect(result.problems.map((problem) => problem.tile)).toEqual(['c', 'd'])
    // 同 y 不同 h 也不是一个带。
    expect(regionsOf(read(at('a', 0, 2, 12, 10, 'lead'), at('b', 12, 2, 12, 8, 'lead')))).toEqual(['lead', 'secondary'])
  })

  it('边栏要贴右边：x + w 不到 40 的降成次级', () => {
    const result = read(at('r', 30, 2, 8, 22, 'rail'), at('s', 32, 2, 8, 22, 'rail'))
    expect(regionsOf(result)).toEqual(['secondary', 'rail'])
    expect(result.problems).toMatchObject([{ tile: 'r', region: 'rail' }])
  })

  it('checkBoard 只报不改；降级后的看板再查没有问题', () => {
    const raw = { tiles: [{ ...at('r', 0, 2, 8, 22), region: 'rail' as const }] }
    expect(checkBoard(raw)).toHaveLength(1)
    expect(raw.tiles[0].region).toBe('rail')
    expect(checkBoard(read(at('r', 0, 2, 8, 22, 'rail')).board)).toEqual([])
  })

  it('区域定默认分量：报头 hero、头条与次级 standard、边栏 compact', () => {
    expect(BOARD_REGIONS.map((region) => REGION_EMPHASIS[region])).toEqual(['hero', 'standard', 'standard', 'compact'])
  })

  it('内置看板的区域都合规则，不靠读取时降级', () => {
    for (const item of BUILT_IN_BOARDS) {
      expect(checkBoard(item.board)).toEqual([])
      expect(item.board.tiles.filter((tile) => tile.region === 'masthead').length).toBeLessThanOrEqual(1)
    }
  })

  it('报头是市场状态条的看板，梯队那格用「连板梯队」：最高板与封板率报头已有，不再画一遍（0059 同屏不重复）', () => {
    for (const item of BUILT_IN_BOARDS) {
      for (const page of item.board.pages?.map((it) => it.tiles) ?? [item.board.tiles]) {
        const strip = page.some((tile) => tile.region === 'masthead' && tile.tools[0] === 'cn-market-strip')
        if (strip) for (const tile of page) expect(tile.tools[0], `${item.id}/${tile.id}`).not.toBe('cn-limit-ladder')
      }
    }
  })

  it('「盘前盘中盘后」的盘中一页（#3124）：整宽报头、头条带左资金轮动右题材、右边连板梯队从头条带贯到第三排、左下封得牢吗、右下炸板和量能', () => {
    const live = livePage()
    const by = (region: string) => live.tiles.filter((tile) => regionOf(tile) === region)
    expect(by('masthead')).toMatchObject([{ x: 0, y: 0, w: 40, h: 3 }])
    const lead = by('lead')
    expect(lead.map((tile) => [tile.tools[0], tile.x, tile.w])).toEqual([
      ['cn-money-shift', 0, 11],
      ['cn-themes', 11, 18],
    ])
    expect(new Set(lead.map((tile) => `${tile.y}/${tile.h}`))).toEqual(new Set(['3/8']))
    expect(live.tiles.filter((tile) => tile.x >= 29)).toMatchObject([
      { x: 29, y: 3, w: 11, h: 14, tools: ['cn-ladder-replay', 'cn-ladder-groups'] },
      { x: 29, y: 17, w: 11, h: 7, tools: ['cn-turnover-forecast', 'cn-intraday'] },
    ])
    expect(live.tiles.filter((tile) => tile.y >= 11).map((tile) => tile.tools[0])).toEqual([
      'cn-seal-book',
      'cn-market-changes',
      'cn-broken-drop',
      'cn-turnover-forecast',
    ])
    // 工具条里已有三条指数，盘中页不再单放「A 股指数」。
    expect(live.tiles.flatMap((tile) => tile.tools)).not.toContain('cn-indices')
  })

  it('「主线」自己占一页、只放它一个；老看板的功能都还在「盘中」那一页', () => {
    const review = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
    const main = review.pages!.find((page) => page.id === 'main')!
    expect(main.tiles.map((tile) => tile.tools)).toEqual([['cn-day-trails']])
    expect(livePage().tiles.flatMap((tile) => tile.tools)).toHaveLength(25)
  })

  it('同一个工具在一页里只摆一处（#3124：原来炸板、跌停、昨日涨停都是「涨停池」）', () => {
    const review = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
    for (const page of review.pages ?? []) {
      const tools = page.tiles.flatMap((tile) => tile.tools)
      expect(new Set(tools).size, page.id).toBe(tools.length)
    }
  })

  it('同屏不重复（决策记录 0059）：「盘前盘中盘后」的盘中一页里除报头外，没有工具再读报头读数用到的涨平跌家数、成交额、涨停跌停家数', () => {
    const live = livePage()
    const toolOf = (id: string) => BUILT_IN_TOOLS.find((tool) => tool.id === id)!
    const masthead = live.tiles.filter((tile) => regionOf(tile) === 'masthead').flatMap((tile) => tile.tools)
    expect(masthead).toEqual(['cn-desk-pulse'])
    // 只认 field 调用读的列；分布柱两端的「跌停」「涨停」是分布的一部分，不是读数，不在内。报头自己是一个件（MarketHead），读哪几列见 market-head-model.ts。
    const counts = ['rising', 'unchanged', 'falling', 'amount', 'limitUp', 'limitDown']
    for (const tile of live.tiles.filter((item) => regionOf(item) !== 'masthead'))
      for (const id of tile.tools) {
        const repeated = counts.filter((column) => fieldsRead(toolOf(id).definition).has(column))
        expect(repeated, `${tile.id} 里的 ${id}`).toEqual([])
      }
  })

  it('一格的区域换成别的写法（旧存档的 role）不再认', () => {
    const result = read({ ...at('a', 0, 0, 8, 6), role: 'main' })
    expect(regionsOf(result)).toEqual(['secondary'])
  })
})

describe('分页的看板（#2194「盘前盘中盘后」）', () => {
  const tileAt = (id: string, tools: string[]) => ({ id, x: 0, y: 0, w: 40, h: 24, tools, active: 0 })
  const paged = (): Board => ({
    preset: 'cn-review',
    tiles: [tileAt('a1', ['cn-indices'])],
    pages: [
      { id: 'one', tiles: [tileAt('a1', ['cn-indices'])] },
      { id: 'two', tiles: [tileAt('b1', ['cn-gainers'])] },
    ],
    page: 0,
  })

  it('「盘前盘中盘后」是一张看板、三个页签：盘前、盘中、盘后；每页都铺满 40 列 × 24 行，格子 id 跨页不重名', () => {
    const review = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!
    expect(review.pages?.map((page) => page.name)).toEqual(['盘前', '主线', '盘中', '盘后'])
    expect(review.board.pages?.map((page) => page.id)).toEqual(['pre', 'main', 'live', 'after'])
    expect(review.board.tiles).toEqual(review.board.pages![0].tiles)
    const ids = allTiles(review.board).map((tile) => tile.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const page of review.board.pages!) {
      const cells = new Set<string>()
      for (const tile of page.tiles)
        for (let x = tile.x; x < tile.x + tile.w; x += 1)
          for (let y = tile.y; y < tile.y + tile.h; y += 1) cells.add(`${x},${y}`)
      expect(cells.size, page.id).toBe(BOARD_COLS * boardRows({ tiles: page.tiles }))
    }
    // 原来单列的几份模板合进来了，不留兼容。
    const ids2 = AUTHORED_BOARDS.map((item) => item.id)
    for (const folded of ['cn-pre', 'cn-auction-desk', 'cn-live', 'cn-session', 'cn-after'])
      expect(ids2).not.toContain(folded)
  })

  it('页名跟着模板与界面语言走；不是模板来的叫「第 n 页」', () => {
    const review = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
    expect([0, 1, 2, 3].map((index) => pageName(review, index))).toEqual(['盘前', '主线', '盘中', '盘后'])
    expect(pageName({ ...paged(), preset: undefined }, 1)).toBe('第 2 页')
  })

  it('写出去再读回来：当前页的改动回写进 pages，不另存一份 tiles', () => {
    const moved = applyBoardAction(paged(), { type: 'layout', items: [{ id: 'a1', x: 0, y: 0, w: 20, h: 24 }] })
    const text = boardText(moved)
    expect(JSON.parse(text)).not.toHaveProperty('tiles')
    const read = readBoard(text)!.board
    expect(read.pages![0].tiles[0].w).toBe(20)
    expect(read.tiles).toEqual(read.pages![0].tiles)
    expect(read.pages![1].tiles[0].w).toBe(40)
  })

  it('切页：tiles 换成那一页的格子，上一页的改动留着；越界、已经在这一页、没分页都原样返回', () => {
    const edited = applyBoardAction(paged(), { type: 'params', tile: 'a1', tool: 'cn-indices', params: '{"x":1}' })
    const next = applyBoardAction(edited, { type: 'page', index: 1 })
    expect(next.page).toBe(1)
    expect(next.tiles.map((tile) => tile.id)).toEqual(['b1'])
    expect(syncPages(next).pages![0].tiles[0].params).toEqual({ 'cn-indices': '{"x":1}' })
    const back = readBoard(boardText(applyBoardAction(next, { type: 'page', index: 0 })))!.board
    expect(back.tiles[0].params).toEqual({ 'cn-indices': '{"x":1}' })
    const same = paged()
    expect(applyBoardAction(same, { type: 'page', index: 0 })).toBe(same)
    expect(applyBoardAction(same, { type: 'page', index: 2 })).toBe(same)
    expect(applyBoardAction(same, { type: 'page', index: -1 })).toBe(same)
    const single = board()
    expect(applyBoardAction(single, { type: 'page', index: 1 })).toBe(single)
  })

  it('在第二页加一格：新格子的 id 不跟别的页撞；用到的工具是各页合起来的', () => {
    const second = applyBoardAction(paged(), { type: 'page', index: 1 })
    const added = applyBoardAction(second, { type: 'add', tool: 'cn-losers' })
    const ids = allTiles(added).map((tile) => tile.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(boardTools(added).sort()).toEqual(['cn-gainers', 'cn-indices', 'cn-losers'])
    expect(isAshareBoard(added)).toBe(true)
    expect(isAshareBoard(applyBoardAction(added, { type: 'add', tool: 'web-page' }))).toBe(true)
    expect(isAshareBoard(applyBoardAction(added, { type: 'add', tool: 'correlation' }))).toBe(false)
    expect(isAshareBoard({ tiles: [] })).toBe(false)
  })

  it('读不进的写法：页号重复、没有页、超过上限、格子 id 跨页重名', () => {
    const page = (id: string, tile: string) => ({ id, tiles: [tileAt(tile, ['cn-indices'])] })
    const read = (pages: unknown) => readBoard(JSON.stringify({ pages }))
    expect(read([page('x', 'a'), page('y', 'b')])).not.toBeNull()
    expect(read([page('x', 'a'), page('x', 'b')])).toBeNull()
    expect(read([])).toBeNull()
    expect(read([page('x', 'a'), page('y', 'a')])).toBeNull()
    expect(read(Array.from({ length: MAX_BOARD_PAGES + 1 }, (_, i) => page(`p${i}`, `t${i}`)))).toBeNull()
    expect(readBoard(JSON.stringify({ page: 1, pages: [page('x', 'a'), page('y', 'b')] }))!.board.tiles[0].id).toBe('b')
    expect(readBoard(JSON.stringify({ page: 9, pages: [page('x', 'a'), page('y', 'b')] }))!.board.page).toBe(0)
  })

  it('每页各自查区域：第二页的报头不在第 0 行也报出来、降成次级', () => {
    const bad = { ...tileAt('m', ['cn-market-strip']), y: 3, region: 'masthead' }
    const result = readBoard(
      JSON.stringify({
        pages: [
          { id: 'x', tiles: [tileAt('a', ['cn-indices'])] },
          { id: 'y', tiles: [bad] },
        ],
      }),
    )!
    expect(result.problems.map((problem) => problem.tile)).toEqual(['m'])
    expect(result.board.pages![1].tiles[0].region).toBeUndefined()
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

  it('「题材涨停」：顶条是市场全景与预测成交，下面题材卡加涨停瀑布图（时间线与梯队在页签里）；全景条之外不再放同样的读数', () => {
    const found = BUILT_IN_BOARDS.find((item) => item.id === 'cn-theme-limit')!.board
    const byId = new Map(found.tiles.map((item) => [item.id, item]))
    expect(byId.get('pulse')).toMatchObject({ region: 'masthead', y: 0, tools: ['cn-market-pulse'] })
    expect(byId.get('forecast')).toMatchObject({ y: 0, tools: ['cn-turnover-forecast'] })
    expect(byId.get('desk')).toMatchObject({
      region: 'lead',
      tools: ['cn-limit-desk', 'cn-limit-up-feed', 'cn-limit-ladder'],
    })
    expect(boardTools(found)).not.toContain('cn-market-strip')
    expect(checkBoard(found)).toEqual([])
  })

  it('有「板块成分」的看板：一格里能选新浪板块的，默认显示的就是它（成分只认新浪的板块名，东方财富的点了会报对不上；#2181 独立审）', () => {
    const tools = new Map(BUILT_IN_TOOLS.map((tool) => [tool.id, tool]))
    // 点一行写进联动组板块的那张表，查的是哪个数据集；不写板块的工具是 null。
    const sectorSource = (id: string) => {
      const table = tools.get(id)?.definition.components.find((item) => item.linkAs === 'sector')
      return table ? ((table.rows as { args?: { dataset?: unknown } } | undefined)?.args?.dataset ?? null) : null
    }
    let checked = 0
    for (const item of BUILT_IN_BOARDS) {
      if (!item.board.tiles.some((tile) => tile.tools.includes('cn-board-members'))) continue
      for (const tile of item.board.tiles) {
        if (!tile.tools.some((id) => sectorSource(id) === 'cn.fundFlow')) continue
        checked++
        expect({ board: item.id, tile: tile.id, source: sectorSource(tile.tools[tile.active]) }).toEqual({
          board: item.id,
          tile: tile.id,
          source: 'cn.fundFlow',
        })
      }
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('没有的编号不给设置', () => {
    expect(builtInBoardSettings('nope')).toBeNull()
  })
})

describe('还没接数据源的块不占格子（#2271 第 1 条）', () => {
  const pending = new Set(['p1', 'p2'])
  const tile = (id: string, x: number, y: number, w: number, h: number, tools: string[], region?: 'lead') => ({
    id,
    x,
    y,
    w,
    h,
    tools,
    active: 0,
    ...(region ? { region } : {}),
  })

  it('叠着页签的格子只去掉没接上的页签；当前页签被去掉就回到第一个', () => {
    const [live] = liveTiles([{ ...tile('a', 0, 0, 40, 24, ['p1', 'cn-indices', 'cn-gainers']), active: 0 }], pending)
    expect(live.tools).toEqual(['cn-indices', 'cn-gainers'])
    expect(live.active).toBe(0)
    const [kept] = liveTiles([{ ...tile('a', 0, 0, 40, 24, ['p1', 'cn-indices', 'cn-gainers']), active: 2 }], pending)
    expect(kept.active).toBe(1)
  })

  it('整格都没接上的格子去掉，同行同高的邻格横着补上它的地方', () => {
    const live = liveTiles([tile('x', 0, 0, 14, 12, ['p1']), tile('y', 14, 0, 26, 12, ['cn-indices'])], pending)
    expect(live).toEqual([expect.objectContaining({ id: 'y', x: 0, y: 0, w: 40, h: 12 })])
    const left = liveTiles([tile('y', 0, 0, 26, 12, ['cn-indices']), tile('x', 26, 0, 14, 12, ['p1'])], pending)
    expect(left).toEqual([expect.objectContaining({ id: 'y', x: 0, w: 40 })])
  })

  it('没有同行的邻格就由同列的邻格竖着补；头条格不竖着长（头条带要同 y 同高）', () => {
    const column = liveTiles([tile('y', 0, 0, 20, 12, ['cn-indices']), tile('x', 0, 12, 20, 12, ['p1'])], pending)
    expect(column).toEqual([expect.objectContaining({ id: 'y', h: 24 })])
    const lead = liveTiles([tile('y', 0, 0, 20, 12, ['cn-indices'], 'lead'), tile('x', 0, 12, 20, 12, ['p1'])], pending)
    expect(lead).toEqual([expect.objectContaining({ id: 'y', h: 12 })])
  })

  it('接上以后（待接清单里没有它）原样摆出，位置不变', () => {
    const tiles = [tile('x', 0, 0, 14, 12, ['p1']), tile('y', 14, 0, 26, 12, ['cn-indices'])]
    expect(liveTiles(tiles, new Set())).toEqual(tiles)
  })

  it('内置看板里没有任何一个没接上的块占着格子；每份看板的「还没接上」列全', () => {
    const pendingTools = BUILT_IN_TOOLS.filter((tool) => tool.pending).map((tool) => tool.id)
    expect(pendingTools.length).toBeGreaterThan(0)
    for (const item of BUILT_IN_BOARDS) for (const id of pendingTools) expect(boardTools(item.board)).not.toContain(id)
    const waiting = Object.fromEntries(
      AUTHORED_BOARDS.filter((item) => item.waiting.length > 0).map((item) => [item.id, item.waiting]),
    )
    expect(waiting).toEqual({
      'cn-review': ['cn-us-themes'],
      'cn-funds': ['cn-etf', 'cn-fund-estimate'],
    })
    // 模板里写的没接上的块，合起来正好是全部没接上的块：不多不少。
    expect([...new Set(Object.values(waiting).flat())].sort()).toEqual([...pendingTools].sort())
  })

  it('「选股分析」：历史牛股接上了（#2990），回到右上那一格、跟百日新高叠成页签；「情绪恐贪」恐贪指数占左列、右边上下是涨跌结构与情绪走势', () => {
    const screen = BUILT_IN_BOARDS.find((item) => item.id === 'cn-screen')!.board
    expect(screen.tiles.map((item) => item.tools)).toEqual([
      ['cn-rps', 'cn-formula-screen'],
      ['cn-bull-history', 'cn-new-high'],
      ['cn-quotes', 'cn-gainers', 'cn-amount'],
    ])
    const fear = BUILT_IN_BOARDS.find((item) => item.id === 'cn-fear-greed-desk')!.board
    expect(fear.tiles.map((item) => [item.tools[0], item.x, item.y, item.w, item.h])).toEqual([
      ['cn-fear-greed', 0, 0, 20, 24],
      ['cn-market-breadth', 20, 0, 20, 12],
      ['cn-sentiment-history', 20, 12, 20, 12],
    ])
  })

  it('整份都没接上的看板（基金与 ETF）不进内置看板、也就不进「从模板新建」，开不出来', () => {
    expect(BUILT_IN_BOARDS.map((item) => item.id)).not.toContain('cn-funds')
    expect(AUTHORED_BOARDS.map((item) => item.id)).toContain('cn-funds')
    expect(builtInBoardSettings('cn-funds')).toBeNull()
  })

  it('看板底下的「还没接上」：从模板来的列出还没接上的块；已经在看板里的、不是模板来的都不列', () => {
    const review = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
    expect(boardWaiting(review)).toEqual(['cn-us-themes'])
    expect(boardWaiting({ ...review, preset: undefined })).toEqual([])
    const placed = { ...review.tiles[1], tools: ['cn-us-themes'] }
    expect(boardWaiting({ preset: 'cn-review', tiles: [placed] })).toEqual([])
  })
})
