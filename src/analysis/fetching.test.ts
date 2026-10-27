// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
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
  it('list 在没变化时返回同一个数组（给 useSyncExternalStore 的快照要稳定）', () => {
    const registry = createFetchRegistry()
    registry.begin({ name: 'x', source: null })
    expect(registry.list()).toBe(registry.list())
  })
})
