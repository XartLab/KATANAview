// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { FetchSummary } from '../../analysis/fetching'
import { tilePhase, tileStatus } from './tile-status'

const summary = (patch: Partial<FetchSummary>): FetchSummary => ({
  fetching: false,
  since: null,
  settled: 0,
  rows: 0,
  error: null,
  preparing: null,
  asOf: {},
  queries: [],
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
  it('一个查询回了空表、另一个头一次还没回来：还是在取，不说返回为空（#3124）', () => {
    const query = { lastSuccessAt: null, lastErrorAt: null } as FetchSummary['queries'][number]
    const queries = [{ ...query, lastSuccessAt: 1 }, query]
    expect(tileStatus(summary({ fetching: true, since: 1, settled: 1, queries }), false)).toBe('fetching')
    expect(tileStatus(summary({ fetching: true, since: 1, settled: 1, queries: [queries[0]] }), false)).toBe('empty')
  })
  it('服务第一次取还没取完：是准备中，不是报错也不是返回为空（#3124）', () => {
    expect(tileStatus(summary({ settled: 1, preparing: { done: 743, total: 747 } }), false)).toBe('preparing')
    expect(tileStatus(summary({ settled: 1, rows: 3, preparing: { done: 1, total: 2 } }), false)).toBe('data')
  })
  it('服务还在取时每隔几秒就有一次「准备中」的回答：等再久也不写超时，只有真没回应才是超时（事件日历第一次要取近半分钟）', () => {
    const preparing = summary({ fetching: true, since: 1, settled: 1, preparing: { done: 2, total: 5 } })
    expect(tileStatus(preparing, true)).toBe('preparing')
    expect(tileStatus(summary({ fetching: true, since: 1, settled: 0 }), true)).toBe('timeout')
  })
  it('取完了没有行：有原因是报错，没有是返回为空；定时重取时照最后一次的结果，不在两种之间来回换', () => {
    expect(tileStatus(summary({ settled: 1 }), false)).toBe('empty')
    expect(tileStatus(summary({ settled: 1, error: { id: 'e' } }), false)).toBe('error')
    expect(tileStatus(summary({ fetching: true, since: 5, settled: 1 }), true)).toBe('empty')
  })
})

describe('一格在哪一步', () => {
  const summary = (fetching: boolean) => ({ fetching }) as Parameters<typeof tilePhase>[1]
  it('取数状态归到五步，有数再取是「在换」，不退回骨架', () => {
    expect(tilePhase('fetching', summary(true))).toBe('loading')
    expect(tilePhase('preparing', summary(true))).toBe('loading')
    expect(tilePhase('data', summary(false))).toBe('shown')
    expect(tilePhase('data', summary(true))).toBe('refreshing')
    expect(tilePhase('empty', summary(false))).toBe('none')
    expect(tilePhase('timeout', summary(true))).toBe('error')
    expect(tilePhase('error', summary(false))).toBe('error')
    // 换了日期还没交上来取数状况：没有旧数可拿，也不先画空态。
    expect(tilePhase('none', null)).toBe('shown')
  })
})
