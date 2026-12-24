// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { clearFocusedTrip, setFocusedTrip, useFocusedTrip } from './focused-trip'

describe('聚焦的一笔交易', () => {
  it('按图记；设了才有、清掉才没有；清一个没有的返回 false（Esc 据此不吃按键）', () => {
    expect(clearFocusedTrip('c1')).toBe(false)
    setFocusedTrip('c1', { trip: 'a|BTC|net|t:f1', symbol: 'BTC@x' })
    expect(clearFocusedTrip('c2')).toBe(false)
    expect(clearFocusedTrip('c1')).toBe(true)
    expect(clearFocusedTrip('c1')).toBe(false)
  })

  it('一笔交易分两次成交，前一次选中的清理不能取消后一次的定位', () => {
    const previous = { trip: 'trip', symbol: 'BTC@x', reviewKey: 'first' }
    const current = { ...previous, reviewKey: 'second' }
    setFocusedTrip('c3', previous)
    setFocusedTrip('c3', current)
    expect(clearFocusedTrip('c3', previous)).toBe(false)
    expect(clearFocusedTrip('c3', current)).toBe(true)
  })

  it('导出 useFocusedTrip 给面板订阅', () => {
    expect(typeof useFocusedTrip).toBe('function')
  })
})
