// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { agentKey } from '../connections/agent/agent-permissions'
import { newConnection } from '../connections/connect/connection'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { builtinToolHost } from './builtin-tools'

// 品种搜索与 K 线两个工具的页面版（#3105）：经工具表（builtin-tools.ts）与 guard（gate.ts）执行，取的是面板用的同一份品种目录与 K 线
// （本机服务的模拟行情经内存里的线协议链路，connections/service/test-service.ts）。结果成形的逐字核对在市场包的 agent-market.test.ts。

vi.mock('../connections/sources/service-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connections/sources/service-sources')>()
  const { simWire } = await import('../connections/service/test-service')
  const wire = simWire()
  const sources = actual.createServiceSources({ link: wire.link })
  sources.set([wire.info])
  return { ...actual, serviceSources: sources }
})

/** 设了就让品种目录「全部没取到」（模拟行情的目录请求失败、手里也没有上次的），看页面版把原因交出去（#3108 评审）。 */
const directoryDown = { on: false }
vi.mock('../connections/sources/data-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connections/sources/data-sources')>()
  return {
    ...actual,
    awaitDirectory: async (connections: readonly string[]) => {
      const state = await actual.awaitDirectory(connections)
      return directoryDown.on
        ? {
            ...state,
            status: 'error' as const,
            instruments: [],
            byRef: new Map(),
            failures: [{ source: 'service:sim', name: '模拟行情', message: 'HTTP 503' }],
          }
        : state
    },
  }
})

const AGENT = 'anthropic/claude-x'
const KEY = agentKey({ kind: 'builtin', name: AGENT })
const CALLER = { kind: 'builtin' as const, name: AGENT }
/** 2026-09-30（周三）北京时间 20:00：收盘后，模拟 A 股这一天的日线已经完整。 */
const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

afterEach(() => {
  vi.useRealTimers()
  directoryDown.on = false
})

async function setup(connected = true) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(EVENING)
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const controller = createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
  if (connected) controller.receiveConnections([{ ...newConnection({ id: 'c-sim', provider: 'sim' }), on: true }])
  return { controller, host: builtinToolHost(createAgentApi(controller), controller.agentGrant) }
}

describe('Agent 的品种搜索与 K 线（页面版）', () => {
  it('两个工具在自带助手与 MCP 的工具表里都有、默认就是读，说明写明参数与上限', async () => {
    const { host } = await setup(false)
    for (const specs of [host.specs(AGENT), host.specs(undefined), host.allSpecs()]) {
      const byName = Object.fromEntries(specs.map((spec) => [spec.name, spec]))
      expect(byName.market_search.description).toContain('read-only, resource state')
      expect(byName.market_search.description).toContain('at most 20')
      expect(byName.market_bars.description).toContain('read-only, resource state')
      expect(byName.market_bars.description).toContain('at most 500')
      expect(byName.market_bars.description).toContain('haltedDays')
    }
  })

  it('经同一道 guard：「读界面状态」设成拒绝时两个工具都回拒绝，不取数', async () => {
    const { host, controller } = await setup()
    controller.registerAgent({ kind: 'builtin', name: AGENT })
    controller.setAgentGrant(KEY, { levels: { state: 'deny' } })
    for (const [tool, args] of [
      ['market_search', ['605990']],
      ['market_bars', ['605990', { count: 5 }]],
    ] as const) {
      const denied = await host.run(CALLER, tool, [...args])
      expect(denied.isError, tool).toBe(true)
      expect(denied.text, tool).toContain('读界面状态')
    }
  })

  it('搜代码：认 sh605990 的写法，带名称、场所、类型与取数的连接', async () => {
    const { host } = await setup()
    const result = await host.run(CALLER, 'market_search', ['sh605990'])
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toMatchObject({
      ok: true,
      results: [
        {
          symbol: '605990.XSHG',
          name: '模拟沪主板',
          venue: 'XSHG',
          type: 'stock',
          connection: { id: 'service:sim', name: '模拟行情' },
        },
      ],
    })
  })

  it('K 线：最近 20 根日线，最新在后，带连接与数据时刻；A 股日线每根带涨跌幅与涨跌停标记', async () => {
    const { host } = await setup()
    const result = await host.run(CALLER, 'market_bars', ['605990', { count: 20 }])
    expect(result.isError).toBe(false)
    const bars = JSON.parse(result.text) as {
      ok: boolean
      connection: { name: string }
      rowCount: number
      asOf: number
      bars: { time: string; changePct: number | null; limit: string | null }[]
    }
    expect(bars).toMatchObject({ ok: true, symbol: '605990.XSHG', period: '1d', connection: { name: '模拟行情' } })
    expect(bars.rowCount).toBe(20)
    expect(bars.bars).toHaveLength(20)
    expect(bars.bars.at(-1)!.time).toBe('2026-09-30')
    const times = bars.bars.map((bar) => bar.time)
    expect(times).toEqual([...times].sort())
    for (const bar of bars.bars) {
      expect(typeof bar.changePct).toBe('number')
      expect(['up', 'down', 'broken', null]).toContain(bar.limit)
    }
  })

  it('没有开着的连接：回 ok: false 和原因，不回空表冒充', async () => {
    const { host } = await setup(false)
    const result = JSON.parse((await host.run(CALLER, 'market_bars', ['605990'])).text) as {
      ok: boolean
      message: string
    }
    expect(result.ok).toBe(false)
    expect(result.message).toContain('没有开着的连接')
  })

  it('品种目录没取到：两个工具都回读取错误与原因，不说「没有这只」（#3108 评审）', async () => {
    const { host } = await setup()
    directoryDown.on = true
    const search = JSON.parse((await host.run(CALLER, 'market_search', ['605990'])).text) as {
      ok: boolean
      message: string
    }
    expect(search).toEqual({ ok: false, message: '品种目录没取到：模拟行情（service:sim）：HTTP 503' })
    const bars = JSON.parse((await host.run(CALLER, 'market_bars', ['605990'])).text) as {
      ok: boolean
      message: string
    }
    expect(bars).toEqual({
      ok: false,
      message: '605990.XSHG 所在连接的品种目录没取到：模拟行情（service:sim）：HTTP 503',
    })
  })
})
