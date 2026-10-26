// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { applyScreenAction, decodeScreens, decodeScreenState, MAX_SCREENS, type Screen } from './screens'

beforeAll(() => activateLocale('zh-CN'))

const STATE = {
  conditions: [{ field: 'changePercent', op: 'gt' as const, value: 5 }],
  columns: ['symbol', 'last'],
  sort: 'changePercent:desc',
}
let n = 0
const newId = () => `s${++n}`

describe('筛选方案（#705）', () => {
  it('读回来：形状不对的条件、列丢掉，数字比较要数、文字比较要字', () => {
    expect(
      decodeScreenState({
        conditions: [
          { field: 'last', op: 'gt', value: 1 },
          { field: 'last', op: 'gt', value: '1' },
          { field: 'product', op: 'eq', value: 'perp' },
          { field: 'product', op: 'eq', value: 2 },
          { field: 'x', op: 'like', value: 'a' },
        ],
        columns: ['symbol', 'symbol', 3, 'last'],
        sort: 7,
      }),
    ).toEqual({
      conditions: [
        { field: 'last', op: 'gt', value: 1 },
        { field: 'product', op: 'eq', value: 'perp' },
      ],
      columns: ['symbol', 'last'],
      sort: '',
    })
    expect(
      decodeScreens([
        { id: 'a', name: ' 涨幅 ', ...STATE },
        { id: 'a', name: '重复' },
        { id: 'b', name: '' },
      ]),
    ).toEqual([{ id: 'a', name: '涨幅', ...STATE }])
  })

  it('另存为、保存、改名：名字不能空、不能重', () => {
    const created = applyScreenAction([], { type: 'create', name: '涨幅榜', state: STATE }, newId)
    expect(created).toMatchObject({ ok: true, id: 's1', list: [{ id: 's1', name: '涨幅榜', ...STATE }] })
    const list = (created as { list: Screen[] }).list
    expect(applyScreenAction(list, { type: 'create', name: '涨幅榜', state: STATE }, newId)).toEqual({
      ok: false,
      message: '已经有叫「涨幅榜」的筛选方案',
    })
    expect(applyScreenAction(list, { type: 'create', name: '  ', state: STATE }, newId).ok).toBe(false)
    const updated = applyScreenAction(list, { type: 'update', id: 's1', state: { ...STATE, sort: 'last:asc' } }, newId)
    expect(updated).toMatchObject({ ok: true, list: [{ name: '涨幅榜', sort: 'last:asc' }] })
    expect(applyScreenAction(list, { type: 'rename', id: 's1', name: '强势' }, newId)).toMatchObject({
      list: [{ id: 's1', name: '强势' }],
    })
    expect(applyScreenAction(list, { type: 'rename', id: 'nope', name: '强势' }, newId)).toEqual({
      ok: false,
      message: '没有这个筛选方案',
    })
  })

  it('复制：紧跟在原来的后面，名字加「副本」，重了加序号；删除', () => {
    const list: Screen[] = [
      { id: 'a', name: '涨幅榜', ...STATE },
      { id: 'b', name: '成交额', ...STATE },
    ]
    const once = applyScreenAction(list, { type: 'duplicate', id: 'a' }, () => 'c') as { list: Screen[]; id: string }
    expect(once.id).toBe('c')
    expect(once.list.map((screen) => screen.name)).toEqual(['涨幅榜', '涨幅榜 副本', '成交额'])
    const twice = applyScreenAction(once.list, { type: 'duplicate', id: 'a' }, () => 'd') as { list: Screen[] }
    expect(twice.list.map((screen) => screen.name)).toEqual(['涨幅榜', '涨幅榜 副本 2', '涨幅榜 副本', '成交额'])
    expect(applyScreenAction(list, { type: 'remove', id: 'a' }, newId)).toMatchObject({ list: [{ id: 'b' }] })
  })

  it('满了不再加', () => {
    const full = Array.from({ length: MAX_SCREENS }, (_, i) => ({ id: `x${i}`, name: `方案 ${i}`, ...STATE }))
    expect(applyScreenAction(full, { type: 'create', name: '再一个', state: STATE }, newId).ok).toBe(false)
    expect(applyScreenAction(full, { type: 'duplicate', id: 'x0' }, newId).ok).toBe(false)
  })
})
