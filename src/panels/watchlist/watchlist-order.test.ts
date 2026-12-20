// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// 载入就切到源语言（中文），文案函数才取得到字。
import '../../i18n/i18n'
import { applyWatchlistAction, watchlistGroups, type Watchlist, type WatchlistItem } from '../kit/symbol/watchlists'
import { orderBlock, orderBlockText, stepPlace } from './watchlist-order'

// 自选表里手动排顺序（#704）：Alt+↑↓ 挪选中的行（含越过分组边界）、挡住时的原因；算出的落点跟列表的 place 动作一致。

const sym = (ref: string): WatchlistItem => ({ type: 'symbol', ref })
const head = (id: string): WatchlistItem => ({ type: 'section', id, name: id, collapsed: false })
const list = (items: WatchlistItem[]): Watchlist => ({ id: 'w', name: 'w', items, sort: null })
const flat = (l: Watchlist) => l.items.map((item) => (item.type === 'section' ? `[${item.id}]` : item.ref))

/** 照 stepPlace 算出的落点经 place 动作挪完的列表。 */
function step(l: Watchlist, picked: string[], direction: 'up' | 'down') {
  const result = stepPlace(watchlistGroups(l), new Set(picked), direction)
  if (!result) return null
  const { position, ...place } = result
  const next = applyWatchlistAction([l], { type: 'place', list: 'w', symbols: picked, ...place }, () => 'x').lists[0]
  return { next, position }
}

const plain = list(['A', 'B', 'C', 'D', 'E'].map(sym))

describe('Alt+↑ / Alt+↓', () => {
  it('越过上面 / 下面那一个没选的行，说挪到第几位', () => {
    const up = step(plain, ['C'], 'up')!
    expect(flat(up.next)).toEqual(['A', 'C', 'B', 'D', 'E'])
    expect(up.position).toBe(2)
    const down = step(plain, ['C'], 'down')!
    expect(flat(down.next)).toEqual(['A', 'B', 'D', 'C', 'E'])
    expect(down.position).toBe(4)
  })

  it('已经在最上面 / 最下面挪不动', () => {
    expect(stepPlace(watchlistGroups(plain), new Set(['A']), 'up')).toBeNull()
    expect(stepPlace(watchlistGroups(plain), new Set(['E']), 'down')).toBeNull()
    expect(stepPlace(watchlistGroups(plain), new Set(['Z']), 'up')).toBeNull()
  })

  it('挪到最后一格时放到末尾（不给 before）', () => {
    const result = stepPlace(watchlistGroups(plain), new Set(['D']), 'down')
    expect(result).toEqual({ section: null, position: 5 })
  })

  it('选了几行一起挪，不相邻的并到一起', () => {
    expect(flat(step(plain, ['B', 'D'], 'up')!.next)).toEqual(['B', 'D', 'A', 'C', 'E'])
    expect(flat(step(plain, ['B', 'C'], 'down')!.next)).toEqual(['A', 'D', 'B', 'C', 'E'])
    // 不相邻的 B、D 往下：越过最后一个选中行（D）下面的 E，B 跟过去。
    expect(flat(step(plain, ['B', 'D'], 'down')!.next)).toEqual(['A', 'C', 'E', 'B', 'D'])
  })
})

describe('越过分组边界', () => {
  const grouped = list([sym('A'), sym('B'), head('g1'), sym('C'), sym('D'), head('g2'), sym('E')])

  it('分组里第一行往上：到上一个分组（没有就是不分组那一段）的末尾', () => {
    expect(flat(step(grouped, ['C'], 'up')!.next)).toEqual(['A', 'B', 'C', '[g1]', 'D', '[g2]', 'E'])
    expect(flat(step(grouped, ['E'], 'up')!.next)).toEqual(['A', 'B', '[g1]', 'C', 'D', 'E', '[g2]'])
  })

  it('分组里最后一行往下：到下一个分组的最前面', () => {
    expect(flat(step(grouped, ['B'], 'down')!.next)).toEqual(['A', '[g1]', 'B', 'C', 'D', '[g2]', 'E'])
    expect(flat(step(grouped, ['D'], 'down')!.next)).toEqual(['A', 'B', '[g1]', 'C', '[g2]', 'D', 'E'])
  })

  it('下一个分组是空的：进去当唯一的一行', () => {
    const empty = list([sym('A'), head('g1')])
    expect(flat(step(empty, ['A'], 'down')!.next)).toEqual(['[g1]', 'A'])
  })

  it('整张列表的头和尾挪不动', () => {
    expect(stepPlace(watchlistGroups(grouped), new Set(['A']), 'up')).toBeNull()
    expect(stepPlace(watchlistGroups(grouped), new Set(['E']), 'down')).toBeNull()
  })

  it('行数跟 place 动作挪完的位置对得上', () => {
    expect(step(grouped, ['E'], 'up')!.position).toBe(5)
    expect(
      flat(step(grouped, ['E'], 'up')!.next)
        .filter((ref) => !ref.startsWith('['))
        .indexOf('E') + 1,
    ).toBe(5)
  })
})

describe('挡住手动排顺序', () => {
  it('按列排序先于合并、合并先于筛选；都没有就不挡', () => {
    expect(orderBlock({ sorted: true, filtered: true, aggregated: true })).toBe('sorted')
    expect(orderBlock({ sorted: false, filtered: true, aggregated: true })).toBe('aggregated')
    expect(orderBlock({ sorted: false, filtered: true, aggregated: false })).toBe('filtered')
    expect(orderBlock({ sorted: false, filtered: false, aggregated: false })).toBeNull()
    // 「全部」「未分组」（W12）压过别的原因：切到列表里才排得了
    expect(orderBlock({ sorted: true, filtered: false, aggregated: false, virtual: true })).toBe('virtual')
    expect(orderBlockText('virtual')).toContain('切到一个列表里排')
  })

  it('每种原因都写明为什么、怎么恢复', () => {
    expect(orderBlockText('sorted')).toBe('按列排序时不能手动排顺序：先点列头回到加进来的顺序')
    expect(orderBlockText('aggregated')).toContain('行模式')
    expect(orderBlockText('filtered')).toContain('清掉搜索与筛选')
  })
})
