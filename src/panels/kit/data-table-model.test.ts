// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  EMPTY_SELECTION,
  clickSelection,
  formatSort,
  moveCursor,
  parseSort,
  tableCsv,
  tableTsv,
} from './data-table-model'

const ORDER = ['a', 'b', 'c', 'd']

describe('排序设置的写法', () => {
  it('来回转换；不认识的列或方向当作不排', () => {
    expect(parseSort('time:desc', ['time', 'qty'])).toEqual({ id: 'time', desc: true })
    expect(parseSort('qty:asc', ['time', 'qty'])).toEqual({ id: 'qty', desc: false })
    expect(parseSort('gone:asc', ['time'])).toBeNull()
    expect(parseSort('time:sideways', ['time'])).toBeNull()
    expect(parseSort('', ['time'])).toBeNull()
    expect(parseSort(3, ['time'])).toBeNull()
    expect(formatSort({ id: 'time', desc: true })).toBe('time:desc')
    expect(formatSort(null)).toBe('')
  })
})

describe('行选择与键盘', () => {
  const none = { range: false, toggle: false }
  it('普通点击只选一行；Ctrl 点选加减；Shift 选一段', () => {
    const one = clickSelection(ORDER, EMPTY_SELECTION, 'b', none)
    expect([...one.selected]).toEqual(['b'])
    const two = clickSelection(ORDER, one, 'd', { range: false, toggle: true })
    expect([...two.selected].sort()).toEqual(['b', 'd'])
    expect([...clickSelection(ORDER, two, 'b', { range: false, toggle: true }).selected]).toEqual(['d'])
    const span = clickSelection(ORDER, one, 'd', { range: true, toggle: false })
    expect([...span.selected]).toEqual(['b', 'c', 'd'])
    expect(span.anchor).toBe('b')
    expect([...clickSelection(ORDER, span, 'a', { range: true, toggle: false }).selected]).toEqual(['a', 'b'])
  })

  it('上下移动在两头停住；没有所在行时从头（往上从尾）开始', () => {
    expect(moveCursor(ORDER, 'b', 'down')).toBe('c')
    expect(moveCursor(ORDER, 'd', 'down')).toBe('d')
    expect(moveCursor(ORDER, 'a', 'up')).toBe('a')
    expect(moveCursor(ORDER, null, 'down')).toBe('a')
    expect(moveCursor(ORDER, null, 'up')).toBe('d')
    expect(moveCursor(ORDER, 'c', 'first')).toBe('a')
    expect(moveCursor(ORDER, 'a', 'last')).toBe('d')
    expect(moveCursor([], 'a', 'down')).toBeNull()
  })
})

describe('复制与导出的文字', () => {
  it('CSV：含逗号、引号、换行的格子加引号；公式开头的补单引号；负数原样', () => {
    const csv = tableCsv(
      ['品种', '备注', '盈亏'],
      [
        ['BTC,USDT', 'say "hi"\nok', '-5.5'],
        ['=SUM(A1)', '@x', '+3'],
      ],
    )
    expect(csv).toBe('品种,备注,盈亏\n"BTC,USDT","say ""hi""\nok",-5.5\n\'=SUM(A1),\'@x,+3\n')
  })

  it('TSV：制表符分列，格子里的制表符和换行换成空格', () => {
    expect(tableTsv(['a', 'b'], [['x\ty', 'z\nw']])).toBe('a\tb\nx y\tz w')
  })
})
