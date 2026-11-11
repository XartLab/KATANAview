// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { listMarker } from './watchlist-marker'

describe('listMarker', () => {
  it('旗标列表是旗，否则名字开头的表情，否则首字母大写', () => {
    expect(listMarker({ name: '红旗', flag: 'red' })).toEqual({ kind: 'flag', color: 'red' })
    expect(listMarker({ name: '🚀 打新' })).toEqual({ kind: 'emoji', text: '🚀' })
    expect(listMarker({ name: '👨‍👩‍👧 家人' })).toEqual({ kind: 'emoji', text: '👨‍👩‍👧' })
    expect(listMarker({ name: 'strong' })).toEqual({ kind: 'initial', text: 'S' })
    expect(listMarker({ name: '主力' })).toEqual({ kind: 'initial', text: '主' })
    // 数字是首字母，不是表情。
    expect(listMarker({ name: '1号' })).toEqual({ kind: 'initial', text: '1' })
    expect(listMarker({ name: '' })).toEqual({ kind: 'initial', text: '' })
  })
})
