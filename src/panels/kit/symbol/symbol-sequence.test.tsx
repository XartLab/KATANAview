// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  publishSequence,
  retractSequence,
  sequencePosition,
  touchSequence,
  useSequencePosition,
  type SymbolSequence,
} from './symbol-sequence'

// 品种详情的上一只 / 下一只（#2720）：顺序取同组来源列表此刻显示的顺序，到头停住，不循环。
const list = (panel: string, symbols: string[], group: 'A' | 'B' = 'A'): SymbolSequence => ({
  panel,
  group,
  name: panel,
  symbols,
})

describe('sequencePosition', () => {
  it('第几只、上一只与下一只；到头那一边是 null（不循环）', () => {
    const all = [list('自选', ['a', 'b', 'c'])]
    expect(sequencePosition(all, 'A', 'b')).toEqual({
      panel: '自选',
      name: '自选',
      index: 1,
      total: 3,
      previous: 'a',
      next: 'c',
    })
    expect(sequencePosition(all, 'A', 'a')).toMatchObject({ index: 0, previous: null, next: 'b' })
    expect(sequencePosition(all, 'A', 'c')).toMatchObject({ index: 2, previous: 'b', next: null })
  })
  it('只看同组、含当前品种的列表，排在前面（最近在用）的优先；不联动、没有品种、哪张都没有是 null', () => {
    const all = [list('别组', ['b', 'x'], 'B'), list('热门', ['z']), list('自选', ['a', 'b'])]
    expect(sequencePosition(all, 'A', 'b')).toMatchObject({ name: '自选', index: 1 })
    expect(sequencePosition(all, 'B', 'b')).toMatchObject({ name: '别组', index: 0 })
    expect(sequencePosition(all, null, 'b')).toBeNull()
    expect(sequencePosition(all, 'A', null)).toBeNull()
    expect(sequencePosition(all, 'A', 'q')).toBeNull()
  })
})

function Probe({ symbol }: { symbol: string }) {
  const position = useSequencePosition('A', symbol)
  return <i>{position ? `${position.name} ${position.index + 1}/${position.total}` : 'none'}</i>
}
const probe = (symbol: string) => renderToStaticMarkup(<Probe symbol={symbol} />)

describe('来源列表报顺序', () => {
  afterEach(() => {
    retractSequence('p1')
    retractSequence('p2')
  })
  it('报了才有；顺序变了（重新排序）位置跟着变；关掉就没了', () => {
    expect(probe('b')).toBe('<i>none</i>')
    publishSequence('p1', 'A', '自选', ['a', 'b', 'c'])
    expect(probe('b')).toBe('<i>自选 2/3</i>')
    publishSequence('p1', 'A', '自选', ['c', 'b', 'a', 'd'])
    expect(probe('a')).toBe('<i>自选 3/4</i>')
    retractSequence('p1')
    expect(probe('a')).toBe('<i>none</i>')
  })
  it('同组两张列表都含这只：点过的那张优先；不在联动组里不报', () => {
    publishSequence('p1', 'A', '自选', ['a', 'b'])
    publishSequence('p2', 'A', '热门', ['b', 'c', 'd'])
    expect(probe('b')).toBe('<i>热门 1/3</i>')
    touchSequence('p1')
    expect(probe('b')).toBe('<i>自选 2/2</i>')
    publishSequence('p1', null, '自选', ['a', 'b'])
    expect(probe('b')).toBe('<i>热门 1/3</i>')
  })
  it('点过排首位的表，后加载的同组表不抢走导航；改排序、换表和关表后继续跟随', () => {
    publishSequence('p1', 'A', '连板梯队', ['a', 'b'])
    touchSequence('p1')
    publishSequence('p2', 'A', '最强题材', ['a', 'c', 'd'])
    expect(probe('a')).toBe('<i>连板梯队 1/2</i>')
    publishSequence('p1', 'A', '连板梯队', ['b', 'a'])
    expect(probe('a')).toBe('<i>连板梯队 2/2</i>')
    touchSequence('p2')
    expect(probe('a')).toBe('<i>最强题材 1/3</i>')
    retractSequence('p2')
    expect(probe('a')).toBe('<i>连板梯队 2/2</i>')
  })
  it('改组或撤销后重新报到，不沿用原来点过的优先权', () => {
    publishSequence('p1', 'A', '自选', ['a'])
    touchSequence('p1')
    publishSequence('p1', 'B', '自选', ['a'])
    publishSequence('p1', 'A', '自选', ['a'])
    publishSequence('p2', 'A', '热门', ['a'])
    expect(probe('a')).toBe('<i>热门 1/1</i>')
    touchSequence('p1')
    retractSequence('p1')
    publishSequence('p1', 'A', '自选', ['a'])
    retractSequence('p2')
    publishSequence('p2', 'A', '热门', ['a'])
    expect(probe('a')).toBe('<i>热门 1/1</i>')
  })
  it('一张表里同一只出现几次只算第一次（#2843）：计数不虚高，] 不在两次之间来回', () => {
    publishSequence('p1', 'A', '龙虎榜', ['a', 'b', 'a', 'c', 'b'])
    expect(probe('a')).toBe('<i>龙虎榜 1/3</i>')
    expect(sequencePosition([list('龙虎榜', ['a', 'b', 'c'])], 'A', 'b')).toMatchObject({ previous: 'a', next: 'c' })
    expect(probe('c')).toBe('<i>龙虎榜 3/3</i>')
  })
})
