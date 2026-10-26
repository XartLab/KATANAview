// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
// 载入就切到源语言（中文），文案函数才取得到字。
import '../../i18n/i18n'
import { applyWatchlistAction, type Watchlist } from '../kit/watchlists'
import { dropPlacement, orderBlock, orderBlockText, placeOrder, stepPlacement } from './watchlist-order'

// 自选表里手动排顺序（#704）：拖行的落点、Alt+↑↓ 挪选中的行、挡住时的原因；算出的先后跟列表的 place 动作一致。

const ORDER = ['A', 'B', 'C', 'D', 'E']
const list = (refs: readonly string[]): Watchlist => ({
  id: 'w',
  name: 'w',
  items: refs.map((ref) => ({ type: 'symbol', ref })),
  sort: null,
})
/** 经列表的 place 动作挪完的先后：跟面板里预先算的那一份对得上。 */
const applied = (symbols: string[], before: string | undefined) =>
  applyWatchlistAction([list(ORDER)], { type: 'place', list: 'w', symbols, before }, () => 'x').lists[0].items.map(
    (item) => item.ref,
  )

describe('拖行的落点', () => {
  it('第三行拖到第一行上半：排到最前', () => {
    const placement = dropPlacement(ORDER, ['C'], 'A', 'before')
    expect(placement).toEqual({ before: 'A', order: ['C', 'A', 'B', 'D', 'E'] })
    expect(applied(['C'], 'A')).toEqual(placement!.order)
  })

  it('落在下半：排到那一行后面；最后一行的下半是放到最后', () => {
    expect(dropPlacement(ORDER, ['A'], 'C', 'after')?.order).toEqual(['B', 'C', 'A', 'D', 'E'])
    const last = dropPlacement(ORDER, ['B'], 'E', 'after')
    expect(last).toEqual({ before: undefined, order: ['A', 'C', 'D', 'E', 'B'] })
    expect(applied(['B'], undefined)).toEqual(last!.order)
  })

  it('放回原处没变化', () => {
    expect(dropPlacement(ORDER, ['C'], 'C', 'before')).toBeNull()
    expect(dropPlacement(ORDER, ['C'], 'B', 'after')).toBeNull()
    expect(dropPlacement(ORDER, ['C'], 'D', 'before')).toBeNull()
  })

  it('多选一起拖，按列表里的先后；落点在拖的里面时往后找第一个不拖的', () => {
    expect(dropPlacement(ORDER, ['D', 'B'], 'A', 'before')?.order).toEqual(['B', 'D', 'A', 'C', 'E'])
    expect(placeOrder(ORDER, new Set(['B', 'D']), 'D')).toEqual(['A', 'C', 'B', 'D', 'E'])
    expect(applied(['B', 'D'], 'D')).toEqual(['A', 'C', 'B', 'D', 'E'])
  })
})

describe('Alt+↑ / Alt+↓', () => {
  it('一行上下挪一格', () => {
    expect(stepPlacement(ORDER, new Set(['C']), 'up')).toEqual({ before: 'B', order: ['A', 'C', 'B', 'D', 'E'] })
    expect(stepPlacement(ORDER, new Set(['C']), 'down')).toEqual({ before: 'E', order: ['A', 'B', 'D', 'C', 'E'] })
    expect(stepPlacement(ORDER, new Set(['D']), 'down')).toEqual({
      before: undefined,
      order: ['A', 'B', 'C', 'E', 'D'],
    })
  })

  it('到头了挪不动', () => {
    expect(stepPlacement(ORDER, new Set(['A']), 'up')).toBeNull()
    expect(stepPlacement(ORDER, new Set(['E']), 'down')).toBeNull()
    expect(stepPlacement(ORDER, new Set(['A', 'B']), 'up')).toBeNull()
    expect(stepPlacement(ORDER, new Set(), 'up')).toBeNull()
  })

  it('选中的几行一起挪，不相邻的并到一起', () => {
    expect(stepPlacement(ORDER, new Set(['B', 'C']), 'down')?.order).toEqual(['A', 'D', 'B', 'C', 'E'])
    expect(stepPlacement(ORDER, new Set(['B', 'D']), 'up')?.order).toEqual(['B', 'D', 'A', 'C', 'E'])
    expect(stepPlacement(ORDER, new Set(['B', 'D']), 'down')?.order).toEqual(['A', 'C', 'E', 'B', 'D'])
  })

  it('跟列表的 place 动作挪出来的一样', () => {
    for (const picked of [['C'], ['B', 'D'], ['A', 'E'], ['D', 'E']])
      for (const direction of ['up', 'down'] as const) {
        const step = stepPlacement(ORDER, new Set(picked), direction)
        if (step) expect(applied(picked, step.before)).toEqual(step.order)
      }
  })
})

describe('挡住手动排序', () => {
  it('排序、合并、筛选时不能排，各写一句怎么办', () => {
    expect(orderBlock({ sorted: false, filtered: false, aggregated: false })).toBeNull()
    expect(orderBlock({ sorted: true, filtered: true, aggregated: true })).toBe('sorted')
    expect(orderBlock({ sorted: false, filtered: true, aggregated: true })).toBe('aggregated')
    expect(orderBlock({ sorted: false, filtered: true, aggregated: false })).toBe('filtered')
    expect(orderBlockText('sorted')).toContain('点列头')
  })
})
