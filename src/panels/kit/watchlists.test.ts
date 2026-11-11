// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { watchlistName } from './watchlist-name'
import {
  DEFAULT_WATCHLISTS,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_SECTIONS,
  MAX_WATCHLIST_SYMBOLS,
  applyWatchlistAction,
  decodeWatchlists,
  flagOf,
  switcherOrder,
  resolveWatchlist,
  toggleSymbol,
  watchlistGroups,
  watchlistSymbols,
  type Watchlist,
  type WatchlistItem,
  type WatchlistAction,
} from './watchlists'

const list = (id: string, refs: string[], name = id): Watchlist => ({
  id,
  name,
  items: refs.map((ref) => ({ type: 'symbol', ref })),
  sort: null,
})
let n = 0
const newId = () => `w-${++n}`
const apply = (lists: Watchlist[], action: WatchlistAction) => applyWatchlistAction(lists, action, newId)
const refs = (count: number, prefix = 'S') => Array.from({ length: count }, (_, i) => `${prefix}${i}.SIM`)

describe('自选列表', () => {
  it('读存档：坏条目、重复品种、重复 id 丢掉；一个都没有时给默认列表', () => {
    expect(decodeWatchlists(undefined)).toEqual(DEFAULT_WATCHLISTS)
    expect(decodeWatchlists([])).toEqual(DEFAULT_WATCHLISTS)
    expect(
      decodeWatchlists([
        {
          id: 'a',
          name: ' 主力 ',
          items: [
            { type: 'symbol', ref: 'X.SIM' },
            { type: 'symbol', ref: 'X.SIM' },
            { type: 'what', ref: 'Y' },
            { type: 'symbol', ref: '' },
          ],
          sort: { column: 'price', descending: true },
        },
        { id: 'a', name: '重复', items: [] },
        { id: 'b', name: '', items: [] },
        { id: 'c', name: '坏排序', items: 'nope', sort: { column: 'price' } },
      ]),
    ).toEqual([
      { id: 'a', name: '主力', items: [{ type: 'symbol', ref: 'X.SIM' }], sort: { column: 'price', descending: true } },
      { id: 'c', name: '坏排序', items: [], sort: null },
    ])
  })

  it('读存档：超出上限的列表与品种丢掉', () => {
    const many = Array.from({ length: MAX_WATCHLISTS + 3 }, (_, i) =>
      list(`l${i}`, i === 0 ? refs(MAX_WATCHLIST_SYMBOLS + 5) : []),
    )
    const decoded = decodeWatchlists(many)
    expect(decoded).toHaveLength(MAX_WATCHLISTS)
    expect(decoded[0].items).toHaveLength(MAX_WATCHLIST_SYMBOLS)
  })

  it('新建：没给名字叫「列表 N」，返回新 id；到 50 个不再建', () => {
    const { lists, result } = apply([list('a', [], '自选')], { type: 'create' })
    expect(result).toMatchObject({ ok: true, id: lists[1].id })
    expect(lists[1]).toMatchObject({ name: '列表 2', items: [], sort: null })
    expect(apply(lists, { type: 'create', name: '  期货 ' }).lists[2].name).toBe('期货')
    const full = Array.from({ length: MAX_WATCHLISTS }, (_, i) => list(`l${i}`, []))
    expect(apply(full, { type: 'create' })).toEqual({ lists: full, result: { ok: false, message: '最多 50 个列表' } })
  })

  it('改名、复制（插在原列表后面，品种和排序都带上）、清空、删除；最后一个删不掉', () => {
    const start = [{ ...list('a', ['X.SIM', 'Y.SIM']), sort: { column: 'price', descending: true } }, list('b', [])]
    expect(apply(start, { type: 'rename', list: 'a', name: ' ' }).result).toEqual({
      ok: false,
      message: '名字不能为空',
    })
    expect(apply(start, { type: 'rename', list: 'a', name: '主力' }).lists[0].name).toBe('主力')
    const copied = apply(start, { type: 'duplicate', list: 'a' })
    expect(copied.lists.map((item) => item.name)).toEqual(['a', 'a 副本', 'b'])
    expect(copied.lists[1]).toMatchObject({ items: start[0].items, sort: { column: 'price', descending: true } })
    expect(copied.lists[1].items).not.toBe(start[0].items)
    expect(watchlistSymbols(apply(start, { type: 'clear', list: 'a' }).lists[0])).toEqual([])
    const deleted = apply(start, { type: 'delete', list: 'a' }).lists
    expect(deleted.map((item) => item.id)).toEqual(['b', 'w-deleted'])
    expect(apply(deleted, { type: 'delete', list: 'b' })).toEqual({
      lists: deleted,
      result: { ok: false, message: '最后一个列表不能删' },
    })
    expect(apply(start, { type: 'delete', list: 'zz' }).result).toEqual({ ok: false, message: '列表不存在' })
  })

  it('加品种：已经在的跳过；满了说明几个没加进去；一个都放不下就是失败', () => {
    const start = [list('a', ['X.SIM'])]
    const added = apply(start, { type: 'add', list: 'a', symbols: ['Y.SIM', 'X.SIM', 'Y.SIM'] })
    expect(watchlistSymbols(added.lists[0])).toEqual(['X.SIM', 'Y.SIM'])
    expect(apply(added.lists, { type: 'add', list: 'a', symbols: ['X.SIM'] })).toEqual({
      lists: added.lists,
      result: { ok: true, message: '已经在列表里' },
    })
    expect(apply(start, { type: 'add', list: 'a', symbols: [''] }).result).toEqual({
      ok: false,
      message: '品种代码长度 1–32',
    })
    const almost = [list('a', refs(MAX_WATCHLIST_SYMBOLS - 1))]
    const partly = apply(almost, { type: 'add', list: 'a', symbols: ['P.SIM', 'Q.SIM', 'R.SIM'] })
    expect(partly.result).toEqual({ ok: true, message: '列表满了（最多 250 个），2 个没加进去' })
    expect(watchlistSymbols(partly.lists[0]).at(-1)).toBe('P.SIM')
    expect(apply(partly.lists, { type: 'add', list: 'a', symbols: ['Z.SIM'] }).result).toEqual({
      ok: false,
      message: '列表满了（最多 250 个）',
    })
  })

  it('去掉品种；挪到别的列表（目标放不下就一个都不挪）', () => {
    const start = [list('a', ['X.SIM', 'Y.SIM', 'Z.SIM']), list('b', ['Y.SIM'])]
    expect(watchlistSymbols(apply(start, { type: 'remove', list: 'a', symbols: ['X.SIM', 'Z.SIM'] }).lists[0])).toEqual(
      ['Y.SIM'],
    )
    const moved = apply(start, { type: 'move', from: 'a', to: 'b', symbols: ['X.SIM', 'Y.SIM', 'nope.SIM'] }).lists
    expect(moved.map(watchlistSymbols)).toEqual([['Z.SIM'], ['Y.SIM', 'X.SIM']])
    const full = [list('a', ['X.SIM']), list('b', refs(MAX_WATCHLIST_SYMBOLS))]
    expect(apply(full, { type: 'move', from: 'a', to: 'b', symbols: ['X.SIM'] })).toEqual({
      lists: full,
      result: { ok: false, message: '「b」放不下（最多 250 个）' },
    })
    expect(apply(start, { type: 'move', from: 'a', to: 'a', symbols: ['X.SIM'] }).result.ok).toBe(false)
  })

  it('排序一次定序：组内按给的值排好存进列表，只记箭头在哪一列；之后手动挪就摘掉箭头', () => {
    const start = [list('a', ['X.SIM', 'Y.SIM', 'Z.SIM']), list('b', ['X.SIM'])]
    const values = { 'X.SIM': 1, 'Y.SIM': 3, 'Z.SIM': null }
    const desc = { type: 'sort', list: 'a', sort: { column: 'change', descending: true }, values } as const
    const sorted = apply(start, desc)
    expect(watchlistSymbols(sorted.lists[0])).toEqual(['Y.SIM', 'X.SIM', 'Z.SIM'])
    expect(sorted.lists[0].sort).toEqual({ column: 'change', descending: true })
    expect(sorted.lists[1].sort).toBeNull()
    // 反过来排：没有值的还是在最后。
    const asc = apply(sorted.lists, { ...desc, sort: { column: 'change', descending: false } })
    expect(watchlistSymbols(asc.lists[0])).toEqual(['X.SIM', 'Y.SIM', 'Z.SIM'])
    // 再排时记着的是第一次排序之前的顺序；回到自定义顺序把它还原。
    const shuffled = apply(start, { type: 'place', list: 'a', symbols: ['Z.SIM'], section: null, before: 'X.SIM' })
    const again = apply(shuffled.lists, desc)
    const twice = apply(again.lists, { ...desc, sort: { column: 'change', descending: false } })
    expect(watchlistSymbols(apply(twice.lists, { type: 'sort', list: 'a', sort: null }).lists[0])).toEqual([
      'Z.SIM',
      'X.SIM',
      'Y.SIM',
    ])
    // 手动挪过：箭头摘掉。
    const moved = apply(sorted.lists, { type: 'place', list: 'a', symbols: ['Z.SIM'], section: null, before: 'Y.SIM' })
    expect(moved.lists[0].sort).toBeNull()
    expect(moved.lists[0].customOrder).toBeUndefined()
  })

  it('排序：分组里的品种只在组内排；缺值或列不合法都拒绝', () => {
    const start: Watchlist[] = [
      {
        ...list('a', []),
        items: [
          { type: 'symbol', ref: 'A.SIM' },
          { type: 'section', id: 's1', name: 's1', collapsed: false },
          { type: 'symbol', ref: 'B.SIM' },
          { type: 'symbol', ref: 'C.SIM' },
        ],
      },
    ]
    const values = { 'A.SIM': 9, 'B.SIM': 1, 'C.SIM': 2 }
    const sorted = apply(start, { type: 'sort', list: 'a', sort: { column: 'price', descending: true }, values })
    expect(sorted.lists[0].items.map((item) => (item.type === 'section' ? `[${item.id}]` : item.ref))).toEqual([
      'A.SIM',
      '[s1]',
      'C.SIM',
      'B.SIM',
    ])
    expect(apply(start, { type: 'sort', list: 'a', sort: { column: 'price', descending: true } }).result.ok).toBe(false)
    expect(apply(start, { type: 'sort', list: 'a', sort: { column: '', descending: true }, values }).result).toEqual({
      ok: false,
      message: '排序的列不合法',
    })
  })

  it('面板记的列表找不到时显示第一个；品种搜索里点一下，不在就加、在就去掉', () => {
    const lists = [list('a', ['X.SIM'], '主力'), list('b', [])]
    expect(resolveWatchlist(lists, 'b').id).toBe('b')
    expect(resolveWatchlist(lists, 'gone').id).toBe('a')
    expect(toggleSymbol(lists[0], 'X.SIM')).toEqual({
      action: { type: 'remove', list: 'a', symbols: ['X.SIM'] },
      done: '已从「主力」去掉 X.SIM',
    })
    expect(toggleSymbol(lists[0], 'Y.SIM')).toEqual({
      action: { type: 'add', list: 'a', symbols: ['Y.SIM'] },
      done: '已加进「主力」：Y.SIM',
    })
  })
})

describe('自选分组（#468，照 TradingView 的 section）', () => {
  const sym = (ref: string): WatchlistItem => ({ type: 'symbol', ref })
  const sec = (id: string, name = id, collapsed = false): WatchlistItem => ({ type: 'section', id, name, collapsed })
  const withItems = (items: WatchlistItem[]): Watchlist[] => [{ id: 'a', name: 'a', items, sort: null }]
  /** 列表按分组读成 [组名或 null, 品种…]，断言好读。 */
  const shape = (lists: Watchlist[]) =>
    watchlistGroups(lists[0]).map((group) => [group.section?.name ?? null, ...group.refs.map((ref) => ref[0])])
  const start = withItems([sym('A'), sym('B'), sec('s1', '科技'), sym('C'), sec('s2', '银行'), sym('D')])

  it('加分组：默认叫「分组 N」放在列表最底下，给 before 插在那个品种上面；返回新分组的 id；名字与上限检查', () => {
    const added = apply(start, { type: 'addSection', list: 'a' })
    expect(added.result).toMatchObject({ ok: true, id: expect.stringMatching(/^w-/) })
    expect(shape(added.lists)).toEqual([[null, 'A', 'B'], ['科技', 'C'], ['银行', 'D'], ['分组 3']])
    const above = apply(start, { type: 'addSection', list: 'a', name: ' 自选股 ', before: 'B' })
    expect(shape(above.lists)).toEqual([
      [null, 'A'],
      ['自选股', 'B'],
      ['科技', 'C'],
      ['银行', 'D'],
    ])
    expect(apply(start, { type: 'addSection', list: 'a', before: 'Z' }).result).toEqual({
      ok: false,
      message: '品种不在列表里',
    })
    expect(apply(start, { type: 'addSection', list: 'a', name: 'x'.repeat(65) }).result.ok).toBe(false)
    const full = withItems(Array.from({ length: MAX_WATCHLIST_SECTIONS }, (_, i) => sec(`s${i}`)))
    expect(apply(full, { type: 'addSection', list: 'a' })).toEqual({
      lists: full,
      result: { ok: false, message: '一个列表最多 50 个分组' },
    })
  })

  it('改名、折叠；不存在的分组报错，名字没变原样返回', () => {
    const renamed = apply(start, { type: 'renameSection', list: 'a', section: 's1', name: ' 半导体 ' })
    expect(shape(renamed.lists)[1]).toEqual(['半导体', 'C'])
    expect(apply(start, { type: 'renameSection', list: 'a', section: 's1', name: '  ' }).result).toEqual({
      ok: false,
      message: '名字不能为空',
    })
    expect(apply(start, { type: 'renameSection', list: 'a', section: 's1', name: '科技' }).lists).toBe(start)
    const collapsed = apply(start, { type: 'collapseSection', list: 'a', section: 's2', collapsed: true })
    expect(watchlistGroups(collapsed.lists[0])[2].section).toEqual(sec('s2', '银行', true))
    expect(apply(start, { type: 'collapseSection', list: 'a', section: 'nope', collapsed: true }).result).toEqual({
      ok: false,
      message: '分组不存在',
    })
  })

  it('删分组：默认只删标题行，品种归到上一个分组；withSymbols 连品种一起删（TradingView 的删法）', () => {
    expect(shape(apply(start, { type: 'removeSection', list: 'a', section: 's1' }).lists)).toEqual([
      [null, 'A', 'B', 'C'],
      ['银行', 'D'],
    ])
    const gone = apply(start, { type: 'removeSection', list: 'a', section: 's1', withSymbols: true }).lists
    expect(shape(gone)).toEqual([
      [null, 'A', 'B'],
      ['银行', 'D'],
    ])
    expect(watchlistSymbols(gone[0])).toEqual(['A', 'B', 'D'])
  })

  it('拖动：拖进分组（插在某个品种前面或放末尾）、拖出分组、几个一起按原来的先后挪；位置没变原样返回', () => {
    // 拖进「银行」，放在 D 前面。
    expect(shape(apply(start, { type: 'place', list: 'a', symbols: ['A'], section: 's2', before: 'D' }).lists)).toEqual(
      [
        [null, 'B'],
        ['科技', 'C'],
        ['银行', 'A', 'D'],
      ],
    )
    // 两个一起拖进「科技」末尾：按列表里原来的先后（B 在 D 前面），不按选的先后。
    expect(shape(apply(start, { type: 'place', list: 'a', symbols: ['D', 'B'], section: 's1' }).lists)).toEqual([
      [null, 'A'],
      ['科技', 'C', 'B', 'D'],
      ['银行'],
    ])
    // 拖出分组：回到最上面不属于分组的那一段。
    expect(shape(apply(start, { type: 'place', list: 'a', symbols: ['C'], section: null, before: 'A' }).lists)).toEqual(
      [[null, 'C', 'A', 'B'], ['科技'], ['银行', 'D']],
    )
    // before 不在目标分组里就放末尾；位置没变不改。
    expect(
      shape(apply(start, { type: 'place', list: 'a', symbols: ['A'], section: 's1', before: 'D' }).lists)[1],
    ).toEqual(['科技', 'C', 'A'])
    expect(apply(start, { type: 'place', list: 'a', symbols: ['D'], section: 's2' }).lists).toBe(start)
    // 锚点自己也在拖的品种里（放回自己上半、多选放进选区里）：原地放下不动，不被挪到分组末尾。
    expect(apply(start, { type: 'place', list: 'a', symbols: ['A'], section: null, before: 'A' }).lists).toBe(start)
    expect(apply(start, { type: 'place', list: 'a', symbols: ['A', 'B'], section: null, before: 'B' }).lists).toBe(
      start,
    )
    expect(
      shape(apply(start, { type: 'place', list: 'a', symbols: ['D', 'A'], section: null, before: 'A' }).lists)[0],
    ).toEqual([null, 'A', 'D', 'B'])
    expect(apply(start, { type: 'place', list: 'a', symbols: ['A'], section: 'nope' }).result).toEqual({
      ok: false,
      message: '分组不存在',
    })
  })

  it('分组跟着列表：加品种落在最后一个分组里，清空留下分组，复制带上分组；读存档认分组、丢坏的', () => {
    expect(shape(apply(start, { type: 'add', list: 'a', symbols: ['E'] }).lists).at(-1)).toEqual(['银行', 'D', 'E'])
    expect(shape(apply(start, { type: 'clear', list: 'a' }).lists)).toEqual([[null], ['科技'], ['银行']])
    expect(apply(start, { type: 'duplicate', list: 'a' }).lists[1].items).toEqual(start[0].items)
    expect(decodeWatchlists(JSON.parse(JSON.stringify(start)))).toEqual(start)
    expect(
      decodeWatchlists([
        {
          id: 'a',
          name: 'a',
          items: [
            { type: 'section', id: 's', name: ' 科技 ', collapsed: true },
            { type: 'section', id: 's', name: '重复 id' },
            { type: 'section', id: 't', name: '' },
            { type: 'section', id: 'u', name: '没写折叠' },
            { type: 'symbol', ref: 'X.SIM' },
          ],
        },
      ])[0].items,
    ).toEqual([sec('s', '科技', true), sec('u', '没写折叠'), sym('X.SIM')])
  })
})

describe('收藏列表与旗标（#703）', () => {
  it('收藏的列表在切换时排在最前，其余照原顺序；取消收藏就回去', () => {
    let lists = [list('a', []), list('b', []), list('c', [])]
    lists = apply(lists, { type: 'favorite', list: 'c', on: true }).lists
    expect(switcherOrder(lists).map((item) => item.id)).toEqual(['c', 'a', 'b'])
    expect(lists[2].favorite).toBe(true)
    lists = apply(lists, { type: 'favorite', list: 'c', on: false }).lists
    expect('favorite' in lists[2]).toBe(false)
    expect(apply(lists, { type: 'favorite', list: 'x', on: true }).result.ok).toBe(false)
  })

  it('打旗：自动建那种颜色的列表；换颜色从原来的旗标列表里摘掉；摘旗后哪张都没有', () => {
    let lists = [list('a', ['X.SIM', 'Y.SIM'])]
    const red = apply(lists, { type: 'flag', symbols: ['X.SIM'], color: 'red' })
    lists = red.lists
    const redList = lists.find((item) => item.flag === 'red')!
    expect(redList).toMatchObject({ name: '红旗', id: red.result.ok && red.result.id })
    expect(watchlistSymbols(redList)).toEqual(['X.SIM'])
    expect(flagOf(lists, 'X.SIM')).toBe('red')
    expect(flagOf(lists, 'Y.SIM')).toBe(null)
    lists = apply(lists, { type: 'flag', symbols: ['X.SIM', 'Y.SIM'], color: 'blue' }).lists
    expect(watchlistSymbols(lists.find((item) => item.flag === 'red')!)).toEqual([])
    expect(watchlistSymbols(lists.find((item) => item.flag === 'blue')!)).toEqual(['X.SIM', 'Y.SIM'])
    // 同色再打一次不再建第二张
    lists = apply(lists, { type: 'flag', symbols: ['X.SIM'], color: 'red' }).lists
    expect(lists.filter((item) => item.flag === 'red')).toHaveLength(1)
    lists = apply(lists, { type: 'flag', symbols: ['X.SIM', 'Y.SIM'], color: null }).lists
    expect(flagOf(lists, 'X.SIM')).toBe(null)
    expect(flagOf(lists, 'Y.SIM')).toBe(null)
    // 原来那张普通列表不动
    expect(watchlistSymbols(lists[0])).toEqual(['X.SIM', 'Y.SIM'])
  })

  it('加进、复制进、挪进旗标列表也换旗：品种只留在最后进的那张旗标列表里', () => {
    let lists = apply([list('a', ['X.SIM', 'Y.SIM'])], {
      type: 'flag',
      symbols: ['X.SIM', 'Y.SIM'],
      color: 'red',
    }).lists
    lists = apply(lists, { type: 'flag', symbols: [], color: 'blue' }).lists
    const id = (color: string) => lists.find((item) => item.flag === color)!.id
    // 复制到列表（add）
    lists = apply(lists, { type: 'add', list: id('blue'), symbols: ['X.SIM'] }).lists
    expect(flagOf(lists, 'X.SIM')).toBe('blue')
    expect(watchlistSymbols(lists.find((item) => item.flag === 'red')!)).toEqual(['Y.SIM'])
    // 从普通列表挪进旗标列表（move）
    lists = apply(lists, { type: 'move', from: 'a', to: id('blue'), symbols: ['Y.SIM'] }).lists
    expect(flagOf(lists, 'Y.SIM')).toBe('blue')
    expect(watchlistSymbols(lists.find((item) => item.flag === 'red')!)).toEqual([])
    // 加进普通列表不动旗
    lists = apply(lists, { type: 'add', list: 'a', symbols: ['X.SIM'] }).lists
    expect(flagOf(lists, 'X.SIM')).toBe('blue')
  })

  it('旗标列表满了只加进一部分：没加进去的品种原来的旗留着', () => {
    const full = Array.from({ length: MAX_WATCHLIST_SYMBOLS - 1 }, (_, index) => `S${index}.SIM`)
    let lists = apply([list('a', [])], { type: 'flag', symbols: full, color: 'blue' }).lists
    lists = apply(lists, { type: 'flag', symbols: ['X.SIM', 'Y.SIM'], color: 'red' }).lists
    const blue = lists.find((item) => item.flag === 'blue')!.id
    const added = apply(lists, { type: 'add', list: blue, symbols: ['X.SIM', 'Y.SIM'] })
    expect(added.result.ok).toBe(true)
    expect(flagOf(added.lists, 'X.SIM')).toBe('blue')
    expect(flagOf(added.lists, 'Y.SIM')).toBe('red')
  })

  it('旗标列表不能改名；复制出来的是普通列表；颜色不认识的拒绝', () => {
    const lists = apply([list('a', [])], { type: 'flag', symbols: ['X.SIM'], color: 'green' }).lists
    const green = lists.find((item) => item.flag === 'green')!
    expect(apply(lists, { type: 'rename', list: green.id, name: '别的' }).result.ok).toBe(false)
    const copied = apply(lists, { type: 'duplicate', list: green.id }).lists
    expect(copied.filter((item) => item.flag === 'green')).toHaveLength(1)
    expect(apply(lists, { type: 'flag', symbols: ['X.SIM'], color: 'gold' as never }).result.ok).toBe(false)
  })

  it('读存档：收藏与旗标留下，同一种颜色只认第一张，不认识的颜色丢掉', () => {
    const decoded = decodeWatchlists([
      { ...list('a', ['X.SIM']), favorite: true },
      { ...list('b', ['Y.SIM']), flag: 'red' },
      { ...list('c', ['Z.SIM']), flag: 'red' },
      { ...list('d', []), flag: 'gold', favorite: 'yes' },
    ])
    expect(decoded.map((item) => [item.id, item.favorite ?? null, item.flag ?? null])).toEqual([
      ['a', true, null],
      ['b', null, 'red'],
      ['c', null, null],
      ['d', null, null],
    ])
  })
})

describe('自选自动名（newdata，照工作区）', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('新建的列表存标记：切到英文显示英文；改名后用户写的字照旧，标记去掉', async () => {
    const { lists } = apply([list('a', [], '自选')], { type: 'create' })
    expect(lists[1].autoName).toEqual({ kind: 'list', n: 2 })
    await activateLocale('en')
    expect(watchlistName(lists[1])).toBe('List 2')
    expect(watchlistName(DEFAULT_WATCHLISTS[0])).toBe('Watchlist')
    const renamed = apply(lists, { type: 'rename', list: lists[1].id, name: 'Futures' }).lists[1]
    expect(renamed.autoName).toBeUndefined()
    expect(watchlistName(renamed)).toBe('Futures')
  })

  it('切了语言再新建，自动编号不重：删掉「列表 2」后剩「列表 3」（中文），切到英文新建不能再撞成 List 3', async () => {
    const two = apply([...DEFAULT_WATCHLISTS], { type: 'create' }).lists
    const three = apply(two, { type: 'create' }).lists
    expect(three.map((item) => watchlistName(item))).toEqual(['自选', '列表 2', '列表 3'])
    const without2 = apply(three, { type: 'delete', list: three[1].id }).lists
    await activateLocale('en')
    const created = apply(without2, { type: 'create' }).lists
    const names = created.map((item) => watchlistName(item))
    expect(names).toEqual(['Watchlist', 'List 3', 'List 4'])
    expect(new Set(names).size).toBe(names.length)
    expect(created[2].autoName).toEqual({ kind: 'list', n: 4 })
  })

  it('复制自动名的列表：副本带原名的标记，切到英文跟着翻；分组新建也存标记', async () => {
    const { lists } = apply([...DEFAULT_WATCHLISTS], { type: 'duplicate', list: DEFAULT_WATCHLISTS[0].id })
    expect(lists[1].autoName).toEqual({ kind: 'copy', of: { kind: 'default' } })
    const withGroup = apply(lists, { type: 'addSection', list: lists[1].id }).lists[1]
    const header = withGroup.items.find((item) => item.type === 'section')
    expect(header?.autoName).toEqual({ kind: 'group', n: 1 })
    await activateLocale('en')
    expect(watchlistName(lists[1])).toBe('Watchlist copy')
    expect(watchlistName(header!)).toBe('Group 1')
  })

  it('旗标列表的名字跟颜色走：存标记，切到英文显示英文，存档读回标记还在', async () => {
    const lists = apply([...DEFAULT_WATCHLISTS], { type: 'flag', symbols: ['X.SIM'], color: 'red' }).lists
    const red = lists.find((item) => item.flag === 'red')!
    expect(red.autoName).toEqual({ kind: 'flag', color: 'red' })
    expect(watchlistName(red)).toBe('红旗')
    await activateLocale('en')
    expect(watchlistName(red)).toBe('Red flag')
    const reloaded = decodeWatchlists(JSON.parse(JSON.stringify(lists))).find((item) => item.flag === 'red')!
    expect(reloaded.autoName).toEqual({ kind: 'flag', color: 'red' })
    expect(watchlistName(reloaded)).toBe('Red flag')
  })
})

describe('moveSection', () => {
  const start: Watchlist[] = [
    {
      ...list('a', []),
      items: [
        { type: 'symbol', ref: 'A.SIM' },
        { type: 'section', id: 's1', name: 's1', collapsed: false },
        { type: 'symbol', ref: 'B.SIM' },
        { type: 'section', id: 's2', name: 's2', collapsed: false },
        { type: 'symbol', ref: 'C.SIM' },
      ],
    },
  ]
  const shape = (lists: Watchlist[]) =>
    lists[0].items.map((item) => (item.type === 'section' ? `[${item.id}]` : item.ref))
  it('标题行单独挪：周围的品种换了分组；不给 before 放最后；没有的分组报错；原地不动是 ok', () => {
    const up = apply(start, { type: 'moveSection', list: 'a', section: 's1', before: { ref: 'A.SIM' } })
    expect(shape(up.lists)).toEqual(['[s1]', 'A.SIM', 'B.SIM', '[s2]', 'C.SIM'])
    const end = apply(start, { type: 'moveSection', list: 'a', section: 's1' })
    expect(shape(end.lists)).toEqual(['A.SIM', 'B.SIM', '[s2]', 'C.SIM', '[s1]'])
    const swap = apply(start, { type: 'moveSection', list: 'a', section: 's2', before: { section: 's1' } })
    expect(shape(swap.lists)).toEqual(['A.SIM', '[s2]', '[s1]', 'B.SIM', 'C.SIM'])
    expect(apply(start, { type: 'moveSection', list: 'a', section: 'nope' }).result.ok).toBe(false)
    const same = apply(start, { type: 'moveSection', list: 'a', section: 's1', before: { ref: 'B.SIM' } })
    expect(same.result.ok).toBe(true)
    expect(same.lists).toBe(start)
  })
})

describe('已删除的品种', () => {
  const deletedOf = (lists: Watchlist[]) => lists.find((item) => item.deleted)

  it('去掉、清空、删分组连品种、删列表：去掉的品种汇进一张「已删除的品种」，新的在后，已在的挪到后面', () => {
    let lists = [list('a', ['X1', 'X2', 'X3']), list('b', ['Y1'])]
    lists = apply(lists, { type: 'remove', list: 'a', symbols: ['X1'] }).lists
    expect(watchlistSymbols(deletedOf(lists)!)).toEqual(['X1'])
    lists = apply(lists, { type: 'clear', list: 'a' }).lists
    expect(watchlistSymbols(deletedOf(lists)!)).toEqual(['X1', 'X2', 'X3'])
    lists = apply(lists, { type: 'remove', list: 'b', symbols: ['Y1'] }).lists
    lists = apply([...lists, list('c', ['X1'])], { type: 'delete', list: 'c' }).lists
    expect(watchlistSymbols(deletedOf(lists)!)).toEqual(['X2', 'X3', 'Y1', 'X1'])
    const sectioned = apply([list('s', ['A'])], { type: 'addSection', list: 's' })
    const id = watchlistGroups(sectioned.lists[0])[1].section!.id
    const placed = apply(sectioned.lists, { type: 'place', list: 's', symbols: ['A'], section: id }).lists
    const gone = apply(placed, { type: 'removeSection', list: 's', section: id, withSymbols: true }).lists
    expect(watchlistSymbols(deletedOf(gone)!)).toEqual(['A'])
  })

  it('只删分组标题、列表移走（move）、打旗都不算删', () => {
    const lists = [list('a', ['X1', 'X2']), list('b', [])]
    expect(deletedOf(apply(lists, { type: 'move', from: 'a', to: 'b', symbols: ['X1'] }).lists)).toBeUndefined()
    expect(deletedOf(apply(lists, { type: 'flag', symbols: ['X1'], color: 'red' }).lists)).toBeUndefined()
  })

  it('最多留最近的 100 个；从它里面去掉的就没了；不能改名、删、收藏、加品种、加分组、复制，也不能挪进去', () => {
    const many = Array.from({ length: 120 }, (_, i) => `Y${i}`)
    let lists = apply([list('a', many)], { type: 'clear', list: 'a' }).lists
    const deleted = deletedOf(lists)!
    expect(watchlistSymbols(deleted)).toHaveLength(100)
    expect(watchlistSymbols(deleted).at(-1)).toBe('Y119')
    const id = deleted.id
    for (const action of [
      { type: 'rename', list: id, name: 'x' },
      { type: 'delete', list: id },
      { type: 'favorite', list: id, on: true },
      { type: 'add', list: id, symbols: ['Z'] },
      { type: 'addSection', list: id },
      { type: 'duplicate', list: id },
    ] satisfies WatchlistAction[])
      expect(apply(lists, action).result.ok).toBe(false)
    expect(apply(lists, { type: 'move', from: 'a', to: id, symbols: [] }).result.ok).toBe(false)
    lists = apply(lists, { type: 'remove', list: id, symbols: ['Y119'] }).lists
    expect(watchlistSymbols(deletedOf(lists)!)).not.toContain('Y119')
    expect(watchlistSymbols(deletedOf(lists)!)).toHaveLength(99)
  })

  it('它不占列表个数，也不算「最后一个列表」；存档读回来还是它，名字按当前语言', () => {
    let lists = [list('a', ['X'])]
    lists = apply(lists, { type: 'remove', list: 'a', symbols: ['X'] }).lists
    expect(lists).toHaveLength(2)
    expect(apply(lists, { type: 'delete', list: 'a' }).result.ok).toBe(false)
    const back = decodeWatchlists(JSON.parse(JSON.stringify(lists)))
    expect(deletedOf(back)?.deleted).toBe(true)
    expect(watchlistName(deletedOf(back)!)).toBe('已删除的品种')
  })
})
