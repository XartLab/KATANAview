// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { groupRows, groupTitle } from './groups'

describe('分组列表的分组', () => {
  const rows = [
    { symbol: 'a', tier: 1, status: 'sealed' },
    { symbol: 'b', tier: 3, status: 'sealed' },
    { symbol: 'c', tier: 1, status: 'missed' },
    { symbol: 'd', tier: null, status: 'sealed' },
    { symbol: 'e', tier: 2, status: 'broken' },
    { symbol: 'f', tier: 1, status: 'sealed' },
  ]

  it('组按值从大到小，没有值的组排最后，组里保持进来的顺序', () => {
    const groups = groupRows(rows, { groupBy: 'tier' })
    expect(groups.map((group) => group.value)).toEqual([3, 2, 1, null])
    expect(groups[2].rows.map((row) => row.symbol)).toEqual(['a', 'c', 'f'])
  })

  it('淡的那一段放到组尾', () => {
    const groups = groupRows(rows, { groupBy: 'tier', mutedField: 'status', mutedValues: ['missed', 'broken'] })
    expect(groups[2].rows.map((row) => row.symbol)).toEqual(['a', 'f'])
    expect(groups[2].muted.map((row) => row.symbol)).toEqual(['c'])
    expect(groups[1].rows).toEqual([])
    expect(groups[1].muted.map((row) => row.symbol)).toEqual(['e'])
  })

  it('组名按模板写', () => {
    expect(groupTitle(3, '{value} limit-ups')).toBe('3 limit-ups')
    expect(groupTitle('tech')).toBe('tech')
    expect(groupTitle(null, '{value}')).toBe('—')
  })
})
