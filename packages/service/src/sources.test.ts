// SPDX-License-Identifier: AGPL-3.0-only
import { CHUNK_BYTES, servesBars, type SourceInfo } from '@katanaview/market/wire/protocol'
import { createChannelServer } from '@katanaview/market/wire/serve'
import { createMemoryTransport } from '@katanaview/market/wire/memory-link'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { describe, expect, it } from 'vite-plus/test'
import { createManualClock } from './dev/manual-clock.ts'
import { simAdapter } from './dev/sim-source.ts'
import { createScope, type SourceAdapter } from './sources.ts'

// 多个适配器同时装配（#441）：一个行情源（模拟市场）加一个只提供表格、没有 K 线的源，经线路各自的数据集都能取，
// 只提供表格的那个照样出现在 sources.watch 里。

const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)

/** 只提供表格的数据源：一张固定的表，没有 K 线、没有目录。 */
function tableAdapter(rows = 1): SourceAdapter {
  const info: SourceInfo = {
    id: 'tables',
    venues: ['XSHG'],
    name: '表格源',
    scope: '测试',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities: { query: { ok: true } },
    datasets: [
      {
        id: 'test.fixed',
        name: '固定表',
        params: { type: 'object', properties: {}, additionalProperties: false },
        fields: [{ name: 'code', label: '代码', type: 'text', role: 'key' }],
        refresh: { kind: 'once' },
        origin: { provider: '测试', official: false, note: '单测用的固定表' },
      },
    ],
  }
  return {
    info: () => info,
    open: () => ({
      query: async (dataset) => ({
        dataset,
        asOf: START,
        availableAt: START,
        source: { provider: '测试', fallback: false },
        rows: Array.from({ length: rows }, (_, index) => ({ code: String(600_000 + index), amount: index * 1.5 })),
      }),
    }),
  }
}

describe('多个适配器', () => {
  it('行情源和只提供表格的源同时装配：都在 sources.watch 里，各自的数据集都能取', async () => {
    const clock = createManualClock(START)
    const scope = createScope([simAdapter(), tableAdapter()], clock)
    const transport = createMemoryTransport((io) =>
      createChannelServer({
        version: 'test',
        clock,
        replays: scope.replays,
        sources: scope.sources,
        resolve: (id, at) => scope.resolve(id, at),
        ...io,
      }),
    )
    transport.connect()
    const listed = await new Promise<SourceInfo[]>((resolve) => {
      transport.link.open(
        'sources.watch',
        {},
        {
          data: (body) => resolve((body as { sources: SourceInfo[] }).sources),
          status: () => {},
          done: () => {},
          error: () => {},
        },
      )
    })
    expect(listed.map((info) => [info.id, servesBars(info)])).toEqual([
      ['sim', true],
      ['tables', false],
    ])
    const [sim, tables] = listed.map((info) => createRemoteSource(transport.link, info))
    const signal = new AbortController().signal

    expect(tables.feed).toBeUndefined()
    expect(await tables.query!('test.fixed', {}, signal)).toMatchObject({
      dataset: 'test.fixed',
      rows: [{ code: '600000', amount: 0 }],
    })
    const movers = await sim.query!('sim.movers', { count: 3 }, signal)
    expect(movers.rows).toHaveLength(3)
    // 数据集不串：模拟市场没有固定表。
    await expect(sim.query!('test.fixed', {}, signal)).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('几千行的表：先发表头，行切成几块发（每块不超过 CHUNK_BYTES），拼回来一行不差', async () => {
    const clock = createManualClock(START)
    const scope = createScope([tableAdapter(20_000)], clock)
    const transport = createMemoryTransport((io) =>
      createChannelServer({
        version: 'test',
        clock,
        replays: scope.replays,
        sources: scope.sources,
        resolve: (id, at) => scope.resolve(id, at),
        ...io,
      }),
    )
    transport.connect()
    const remote = createRemoteSource(transport.link, scope.sources.list()[0])
    const table = await remote.query!('test.fixed', {}, new AbortController().signal)
    expect(table.rows).toHaveLength(20_000)
    expect(table.rows[19_999]).toEqual({ code: '619999', amount: 19_999 * 1.5 })
    expect(table).toMatchObject({ dataset: 'test.fixed', asOf: START, source: { provider: '测试' } })
    const chunks = transport.frames.down.filter((text) => text.startsWith('{"type":"data"'))
    expect(chunks.length).toBeGreaterThan(2)
    for (const chunk of chunks) expect(chunk.length).toBeLessThan(CHUNK_BYTES * 1.1)
  })
})
