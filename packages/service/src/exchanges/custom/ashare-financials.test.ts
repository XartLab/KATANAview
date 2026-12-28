// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源做 A 股「财务报表」的候选（#3021）：只有接了 cn.financials 的连接进候选；选了它，A 股的 cn.financials 经它的适配器取。不连外网。
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import type { AdapterSet, SourceAdapter } from '../../sources.ts'
import { customFinancialProviders } from './ashare-financials.ts'

const clock: ServiceClock = { now: () => 0, every: () => () => {} }
const signal = new AbortController().signal

function adapter(id: string, datasets: string[], asked: unknown[][]): SourceAdapter {
  return {
    info: () =>
      ({
        id,
        name: `Custom ${id}`,
        capabilities: {},
        datasets: datasets.map((dataset) => ({ id: dataset, name: dataset })),
      }) as unknown as SourceInfo,
    open: () => ({
      query: async (dataset, params) => {
        asked.push([id, dataset, params])
        return { dataset, rows: [{ from: id }] } as never
      },
    }),
  }
}

describe('按配置接的财务候选', () => {
  it('只列接了 cn.financials 的连接；同一个适配器给同一个 provider；取表经它的 query', async () => {
    const asked: unknown[][] = []
    let adapters = [adapter('fin-a', ['cn.financials'], asked), adapter('pools', ['cn.limitUp'], asked)]
    const listeners = new Set<() => void>()
    const custom: AdapterSet = {
      list: () => adapters,
      watch: (listener) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    }
    const set = customFinancialProviders(custom)
    const first = set.list()
    expect(first.map((item) => [item.id, item.provides])).toEqual([['fin-a', ['financials']]])
    expect(set.list()[0]).toBe(first[0])
    const table = await first[0].open(clock).financials!({ symbol: '600519.XSHG' }, signal)
    expect(table.rows).toEqual([{ from: 'fin-a' }])
    expect(asked).toEqual([['fin-a', 'cn.financials', { symbol: '600519.XSHG' }]])

    let told = 0
    set.watch(() => (told += 1))
    adapters = [adapters[1]]
    for (const listener of listeners) listener()
    expect(told).toBe(1)
    expect(set.list()).toEqual([])
  })
})
