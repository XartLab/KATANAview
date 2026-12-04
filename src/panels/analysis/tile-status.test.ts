// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { FetchSummary } from '../../analysis/fetching'
import { tileStatus } from './tile-status'

const summary = (patch: Partial<FetchSummary>): FetchSummary => ({
  fetching: false,
  since: null,
  settled: 0,
  rows: 0,
  error: null,
  limited: false,
  asOf: {},
  ...patch,
})

describe('tileStatus：看板一格整格没数时是哪一种空（#1801）', () => {
  it('没有取数状况、还没开始取：不盖铭牌', () => {
    expect(tileStatus(null, false)).toBe('none')
    expect(tileStatus(summary({}), false)).toBe('none')
  })
  it('取到过行就是有数，哪怕正在重取或另一个数据集出了错', () => {
    expect(tileStatus(summary({ settled: 1, rows: 3 }), false)).toBe('data')
    expect(tileStatus(summary({ fetching: true, since: 1, settled: 2, rows: 3, error: { id: 'e' } }), true)).toBe(
      'data',
    )
  })
  it('第一次取：没超时是取数中，超时了是超时', () => {
    expect(tileStatus(summary({ fetching: true, since: 1 }), false)).toBe('fetching')
    expect(tileStatus(summary({ fetching: true, since: 1 }), true)).toBe('timeout')
  })
  it('取完了没有行：有原因是报错，没有是返回为空；定时重取时照最后一次的结果，不在两种之间来回换', () => {
    expect(tileStatus(summary({ settled: 1 }), false)).toBe('empty')
    expect(tileStatus(summary({ settled: 1, error: { id: 'e' } }), false)).toBe('error')
    expect(tileStatus(summary({ fetching: true, since: 5, settled: 1 }), true)).toBe('empty')
  })
  it('没取到是预期的限制（没有这一天、不是交易日，#2661）：是限制，不是报错', () => {
    expect(tileStatus(summary({ settled: 1, error: { id: 'e' }, limited: true }), false)).toBe('limit')
  })
})
