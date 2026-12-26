// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { freshnessNow } from '../connections/sources/freshness'
import { createFetchRegistry } from './fetching'

describe('createFetchRegistry', () => {
  it('begin 登记、返回的函数撤销；先报的在前；撤销两次无害；每次变化通知订阅者', () => {
    const registry = createFetchRegistry()
    const changed = vi.fn()
    const off = registry.subscribe(changed)
    const doneA = registry.begin({ name: '涨停池', source: '本机服务' })
    const doneB = registry.begin({ name: '情绪', source: null })
    expect(registry.list().map((entry) => entry.name)).toEqual(['涨停池', '情绪'])
    doneA()
    doneA()
    expect(registry.list()).toEqual([{ name: '情绪', source: null }])
    expect(changed).toHaveBeenCalledTimes(3)
    off()
    doneB()
    expect(registry.list()).toEqual([])
    expect(changed).toHaveBeenCalledTimes(3)
  })
  it('先是本来就没有、后来取到了：不再算没有，之后断供照样认得出停更', () => {
    let clock = 1000
    const registry = createFetchRegistry(() => clock)
    const query = { key: {}, dataset: 'crypto.x', periodMs: 30_000 }
    registry.begin(
      { name: '竞价', source: null },
      query,
    )({ rows: 0, error: { id: 'x', message: '没有' }, absent: true })
    expect(registry.summary().queries[0]).toMatchObject({ absent: true })
    clock = 31_000
    registry.begin({ name: '竞价', source: null }, query)({ rows: 80 })
    const [source] = registry.summary().queries
    expect(source).toMatchObject({ absent: false, lastSuccessAt: 31_000 })
    expect(freshnessNow([{ ...source!, session: 'always' }], clock + 240_000)?.state).toBe('stalled')
  })
  it('list 在没变化时返回同一个数组（给 useSyncExternalStore 的快照要稳定）', () => {
    const registry = createFetchRegistry()
    registry.begin({ name: 'x', source: null })
    expect(registry.list()).toBe(registry.list())
  })
  it('summary 汇总取数状况：在取、最早开始的时刻、取完过几个数据集、行数、没取到行时的出错原因、各数据集的 asOf', () => {
    let clock = 1000
    const registry = createFetchRegistry(() => clock)
    expect(registry.summary()).toEqual({
      fetching: false,
      since: null,
      settled: 0,
      rows: 0,
      error: null,
      preparing: null,
      asOf: {},
      queries: [],
    })
    const limitUp = {}
    const doneA = registry.begin({ name: '涨停池', source: null }, { key: limitUp, dataset: 'cn.limitUp' })
    clock = 2000
    const doneB = registry.begin({ name: '情绪', source: null }, { key: {}, dataset: 'cn.sentiment' })
    expect(registry.summary()).toMatchObject({ fetching: true, since: 1000, settled: 0, rows: 0 })
    doneA({ rows: 0, asOf: 5000 })
    expect(registry.summary()).toMatchObject({ fetching: true, since: 2000, settled: 1, rows: 0, error: null })
    const reason = { id: 'x', message: '超时' }
    doneB({ rows: 0, error: reason })
    expect(registry.summary()).toMatchObject({
      fetching: false,
      since: null,
      settled: 2,
      rows: 0,
      error: reason,
      asOf: { 'cn.limitUp': 5000 },
    })
    // 同一个查询再取一次：只记最后一次，不叠加。
    registry.begin({ name: '涨停池', source: null }, { key: limitUp, dataset: 'cn.limitUp' })({ rows: 12, asOf: 6000 })
    expect(registry.summary()).toMatchObject({ settled: 2, rows: 12, asOf: { 'cn.limitUp': 6000 } })
    // 没变化时是同一个对象（给 useSyncExternalStore 的快照要稳定）。
    expect(registry.summary()).toBe(registry.summary())
  })
  it('同一个数据集的几个查询各记各的（参数不同，如两只品种的分时）：一个取到行、一个返回空，整体算有数；查询销毁就不算了', () => {
    const registry = createFetchRegistry()
    const first = {}
    const second = {}
    registry.begin({ name: '分时', source: null }, { key: first, dataset: 'cn.intraday' })({ rows: 240, asOf: 5000 })
    registry.begin({ name: '分时', source: null }, { key: second, dataset: 'cn.intraday' })({ rows: 0, asOf: 7000 })
    expect(registry.summary()).toMatchObject({ settled: 2, rows: 240, asOf: { 'cn.intraday': 7000 } })
    // 同一个查询定时重取：更新它自己那一条，不叠加。
    registry.begin({ name: '分时', source: null }, { key: first, dataset: 'cn.intraday' })({ rows: 241, asOf: 6000 })
    expect(registry.summary()).toMatchObject({ settled: 2, rows: 241 })
    // 第一个查询销毁（参数换了、格子关了）：只剩返回空的那个。
    registry.forget(first)
    expect(registry.summary()).toMatchObject({ settled: 1, rows: 0, asOf: { 'cn.intraday': 7000 } })
  })
  it('只报「取完了」不带结果的（表格的加载态那种用法）不算取完过', () => {
    const registry = createFetchRegistry()
    registry.begin({ name: 'x', source: null })()
    expect(registry.summary()).toMatchObject({ fetching: false, settled: 0 })
  })
  it('queries 记各查询的新鲜度读数：周期、最近成功、最近出错与原因（成功后旧错误留着，时刻比成功早）；销毁就撤掉（#2720）', () => {
    let clock = 1000
    const registry = createFetchRegistry(() => clock)
    const key = {}
    const query = { key, dataset: 'cn.limitUp', periodMs: 60_000 }
    const done = registry.begin({ name: '涨停池', source: '本机服务' }, query)
    expect(registry.summary().queries).toEqual([
      {
        name: '涨停池',
        dataset: 'cn.limitUp',
        source: '本机服务',
        periodMs: 60_000,
        lastSuccessAt: null,
        lastErrorAt: null,
        lastError: null,
        since: 1000,
        session: 'cn',
      },
    ])
    clock = 1500
    done({ rows: 3 })
    expect(registry.summary().queries[0]).toMatchObject({ lastSuccessAt: 1500, lastErrorAt: null })
    clock = 61_500
    const reason = { id: 'x', message: '超时' }
    registry.begin({ name: '涨停池', source: '本机服务' }, query)({ rows: 3, error: reason })
    expect(registry.summary().queries[0]).toMatchObject({ lastSuccessAt: 1500, lastErrorAt: 61_500, lastError: reason })
    clock = 121_500
    registry.begin({ name: '涨停池', source: '本机服务' }, query)({ rows: 4 })
    expect(registry.summary().queries[0]).toMatchObject({ lastSuccessAt: 121_500, lastErrorAt: 61_500, since: 1000 })
    registry.forget(key)
    expect(registry.summary().queries).toEqual([])
  })
})
