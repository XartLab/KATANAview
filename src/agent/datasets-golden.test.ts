// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { createHash } from 'node:crypto'
import { loadAgentDatasetsGolden } from '@katanaview/market/agent-datasets-golden'
import { shapeOfSpec } from '@katanaview/market/wire/dataset'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { viewsFor } from '../analysis/shapes'
import { datasetTrust } from '../connections/agent/agent-trust'
import { newConnection } from '../connections/connect/connection'
import { serviceSources } from '../connections/sources/service-sources'
import { setDisplayZone } from '../time/current'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { builtinToolHost } from './builtin-tools'

// 四个只读数据集工具的页面版对金样例（决策记录 0064，#3035）：经工具表（builtin-tools.ts）与 guard（gate.ts）执行，交给模型的字逐字对
// packages/market/src/agent-datasets.golden.json。金样例是重构前（main 66d5c89）的页面版跑出来的，本机服务版（service-tools.test.ts）对同一份。
// 「功能不在就会失败」：把 agent-datasets.ts 的截断、外部内容分隔、来源选择、代码归一、交易日新鲜度任何一处改掉，对应那次调用就红。

const golden = loadAgentDatasetsGolden()

afterEach(() => {
  serviceSources.set([])
  setDisplayZone('local')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function controller() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
}

/** 交给模型的字对上期望：短的按解析后的值写回 JSON 再逐字比，长的比长度与 sha256。 */
function expectText(text: string, expected: (typeof golden.expected)[number]) {
  if ('value' in expected) expect(text).toBe(JSON.stringify(expected.value))
  else expect({ length: text.length, sha256: createHash('sha256').update(text).digest('hex') }).toEqual(expected)
}

describe('数据集工具的页面版对金样例', () => {
  it('金样例里的可信度与形状能画的组件跟应用的表一致（服务从页面同步拿到的就是这两张表）', () => {
    for (const [id, trust] of Object.entries(golden.trust)) expect(datasetTrust(id)).toBe(trust)
    for (const info of golden.infos)
      for (const spec of info.datasets ?? [])
        expect(viewsFor(shapeOfSpec(spec))).toEqual(golden.views[shapeOfSpec(spec)])
  })

  it('同一组数据源、表与选择：每次调用交给模型的字逐字相同', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(golden.now)
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(golden.uuid as never)
    setDisplayZone(golden.zone as never)
    serviceSources.set(golden.infos)
    vi.spyOn(serviceSources, 'query').mockImplementation(((source: string) => golden.query(source)) as never)
    const c = await controller()
    c.receiveConnections(
      golden.open.map((source) => ({ ...newConnection({ id: `c-${source}`, provider: source.slice(8) }), on: true })),
    )
    for (const [dataset, source] of Object.entries(golden.choices)) c.setDatasetSource(dataset, source)
    const host = builtinToolHost(createAgentApi(c), c.agentGrant)
    for (const [index, call] of golden.calls.entries()) {
      const result = await host.run({ kind: 'builtin', name: 'fixture/fixture-1' }, call.tool, call.args, {
        unattended: true,
      })
      expect(result.isError, call.tool).toBe(false)
      expectText(result.text, golden.expected[index]!)
    }
  })
})
