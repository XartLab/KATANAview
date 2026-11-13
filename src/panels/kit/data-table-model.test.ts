// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { formatSort, parseSort } from './data-table-model'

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
