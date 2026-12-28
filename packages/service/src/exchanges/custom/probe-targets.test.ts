// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源的「重新检测」（#2784）：只列配置里的数据集（不列 A 股六项能力），限频是配置的 rpm，真取一次记行数；取不到记原文。不连外网。
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { describe, expect, it } from 'vite-plus/test'
import { createAshareProbe } from '../ashare/probe.ts'
import { customProbeTargets } from './probe-targets.ts'
import type { CustomSources } from './sources.ts'

const clock: ServiceClock = { now: () => Date.parse('2026-10-23T12:00:00Z'), every: () => () => {} }

function stubCustom(query: (dataset: string, params: Record<string, unknown>) => Promise<unknown[]>) {
  const calls: { dataset: string; params: Record<string, unknown> }[] = []
  const adapter = {
    info: () => ({ id: 'my-feed', name: 'My feed' }),
    open: () => ({
      query: async (dataset: string, params: Record<string, unknown>) => {
        calls.push({ dataset, params })
        return { rows: await query(dataset, params) }
      },
    }),
  }
  const custom = {
    list: () => [adapter],
    config: () => ({ datasets: { 'cn.dragonTiger': { rpm: 30, timeout: 10 }, 'cn.intraday': { rpm: 6, timeout: 5 } } }),
  } as unknown as CustomSources
  return { custom, calls }
}

describe('按配置接的数据源的检测', () => {
  it('每个数据集一行，限频照配置；要品种的给样本；取到几行写几行，取不到写原文', async () => {
    const { custom, calls } = stubCustom(async (dataset) => {
      if (dataset === 'cn.intraday') throw new WireError('source_error', 'HTTP 401: token expired')
      return [{}, {}, {}]
    })
    const probe = createAshareProbe({ providers: customProbeTargets(custom, clock), clock })
    expect(probe.sources()).toEqual([{ id: 'my-feed', name: 'My feed' }])
    const report = (await probe.run('my-feed'))!
    expect(report.rows.map((row) => row.id)).toEqual(['cn.dragonTiger', 'cn.intraday'])
    expect(report.rows[0]).toMatchObject({
      label: 'Dragon-tiger board',
      limits: { rpm: 30, batch: null },
      last: { outcome: 'ok', detail: { values: { count: 3 } } },
    })
    expect(report.rows[1]).toMatchObject({
      limits: { rpm: 6, batch: null },
      last: { outcome: 'failed', error: 'HTTP 401: token expired' },
    })
    expect(calls.find((call) => call.dataset === 'cn.intraday')?.params).toEqual({ symbol: '600519.XSHG' })
    expect(calls.find((call) => call.dataset === 'cn.dragonTiger')?.params).toEqual({})
    expect(report.log).toHaveLength(2)
  })
})
