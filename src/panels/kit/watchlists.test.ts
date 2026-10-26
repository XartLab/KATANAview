// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_WATCHLISTS,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_SYMBOLS,
  applyWatchlistAction,
  decodeWatchlists,
  resolveWatchlist,
  toggleSymbol,
  watchlistSymbols,
  type Watchlist,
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
const refs = (count: number, prefix = 'S') => Array.from({ length: count }, (_, i) => `${prefix}${i}@sim`)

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
            { type: 'symbol', ref: 'X@sim' },
            { type: 'symbol', ref: 'X@sim' },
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
      { id: 'a', name: '主力', items: [{ type: 'symbol', ref: 'X@sim' }], sort: { column: 'price', descending: true } },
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
    const start = [{ ...list('a', ['X@sim', 'Y@sim']), sort: { column: 'price', descending: true } }, list('b', [])]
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
    expect(deleted.map((item) => item.id)).toEqual(['b'])
    expect(apply(deleted, { type: 'delete', list: 'b' })).toEqual({
      lists: deleted,
      result: { ok: false, message: '最后一个列表不能删' },
    })
    expect(apply(start, { type: 'delete', list: 'zz' }).result).toEqual({ ok: false, message: '列表不存在' })
  })

  it('加品种：已经在的跳过；满了说明几个没加进去；一个都放不下就是失败', () => {
    const start = [list('a', ['X@sim'])]
    const added = apply(start, { type: 'add', list: 'a', symbols: ['Y@sim', 'X@sim', 'Y@sim'] })
    expect(watchlistSymbols(added.lists[0])).toEqual(['X@sim', 'Y@sim'])
    expect(apply(added.lists, { type: 'add', list: 'a', symbols: ['X@sim'] })).toEqual({
      lists: added.lists,
      result: { ok: true, message: '已经在列表里' },
    })
    expect(apply(start, { type: 'add', list: 'a', symbols: [''] }).result).toEqual({
      ok: false,
      message: '品种代码长度 1–32',
    })
    const almost = [list('a', refs(MAX_WATCHLIST_SYMBOLS - 1))]
    const partly = apply(almost, { type: 'add', list: 'a', symbols: ['P@sim', 'Q@sim', 'R@sim'] })
    expect(partly.result).toEqual({ ok: true, message: '列表满了（最多 250 个），2 个没加进去' })
    expect(watchlistSymbols(partly.lists[0]).at(-1)).toBe('P@sim')
    expect(apply(partly.lists, { type: 'add', list: 'a', symbols: ['Z@sim'] }).result).toEqual({
      ok: false,
      message: '列表满了（最多 250 个）',
    })
  })

  it('去掉品种；挪到别的列表（目标放不下就一个都不挪）', () => {
    const start = [list('a', ['X@sim', 'Y@sim', 'Z@sim']), list('b', ['Y@sim'])]
    expect(watchlistSymbols(apply(start, { type: 'remove', list: 'a', symbols: ['X@sim', 'Z@sim'] }).lists[0])).toEqual(
      ['Y@sim'],
    )
    const moved = apply(start, { type: 'move', from: 'a', to: 'b', symbols: ['X@sim', 'Y@sim', 'nope@sim'] }).lists
    expect(moved.map(watchlistSymbols)).toEqual([['Z@sim'], ['Y@sim', 'X@sim']])
    const full = [list('a', ['X@sim']), list('b', refs(MAX_WATCHLIST_SYMBOLS))]
    expect(apply(full, { type: 'move', from: 'a', to: 'b', symbols: ['X@sim'] })).toEqual({
      lists: full,
      result: { ok: false, message: '「b」放不下（最多 250 个）' },
    })
    expect(apply(start, { type: 'move', from: 'a', to: 'a', symbols: ['X@sim'] }).result.ok).toBe(false)
  })

  it('排序按列表各自记住；没变时原样返回', () => {
    const start = [list('a', []), list('b', [])]
    const sorted = apply(start, { type: 'sort', list: 'a', sort: { column: 'change', descending: true } })
    expect(sorted.lists.map((item) => item.sort)).toEqual([{ column: 'change', descending: true }, null])
    expect(apply(sorted.lists, { type: 'sort', list: 'a', sort: { column: 'change', descending: true } }).lists).toBe(
      sorted.lists,
    )
    expect(apply(sorted.lists, { type: 'sort', list: 'a', sort: null }).lists[0].sort).toBeNull()
    expect(apply(start, { type: 'sort', list: 'a', sort: { column: '', descending: true } }).result).toEqual({
      ok: false,
      message: '排序的列不合法',
    })
  })

  it('手动排顺序（#704）：几个品种按原来的先后一起挪到某个品种前面，或放到最后；没变时原样返回', () => {
    const start = [list('a', ['A', 'B', 'C', 'D']), list('b', ['X'])]
    const order = (lists: Watchlist[]) => watchlistSymbols(lists[0])
    expect(order(apply(start, { type: 'place', list: 'a', symbols: ['C'], before: 'A' }).lists)).toEqual([
      'C',
      'A',
      'B',
      'D',
    ])
    expect(order(apply(start, { type: 'place', list: 'a', symbols: ['D', 'A'] }).lists)).toEqual(['B', 'C', 'A', 'D'])
    // 放回原处、不在列表里的品种：不变。
    expect(apply(start, { type: 'place', list: 'a', symbols: ['B'], before: 'C' }).lists).toBe(start)
    expect(apply(start, { type: 'place', list: 'a', symbols: ['X'], before: 'A' }).lists).toBe(start)
    expect(apply(start, { type: 'place', list: 'a', symbols: ['A'], before: 'X' }).result).toEqual({
      ok: false,
      message: '品种不在列表里',
    })
    expect(apply(start, { type: 'place', list: 'z', symbols: ['A'] }).result).toEqual({
      ok: false,
      message: '列表不存在',
    })
  })

  it('面板记的列表找不到时显示第一个；品种搜索里点一下，不在就加、在就去掉', () => {
    const lists = [list('a', ['X@sim'], '主力'), list('b', [])]
    expect(resolveWatchlist(lists, 'b').id).toBe('b')
    expect(resolveWatchlist(lists, 'gone').id).toBe('a')
    expect(toggleSymbol(lists[0], 'X@sim')).toEqual({
      action: { type: 'remove', list: 'a', symbols: ['X@sim'] },
      done: '已从「主力」去掉 X@sim',
    })
    expect(toggleSymbol(lists[0], 'Y@sim')).toEqual({
      action: { type: 'add', list: 'a', symbols: ['Y@sim'] },
      done: '已加进「主力」：Y@sim',
    })
  })
})
