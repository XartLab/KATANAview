// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { loadAgentDatasetsGolden } from '@katanaview/market/agent-datasets-golden'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { agentKey } from '../connections/agent/agent-permissions'
import { newConnection, openSourceIds } from '../connections/connect/connection'
import { localService } from '../connections/service/local-service'
import { serviceSources } from '../connections/sources/service-sources'
import { setDisplayZone } from '../time/current'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { datasetSourcesSnapshot, startDatasetSourcesSync } from './dataset-sources-sync'

// 把来源选择同步给本机服务（#3035，决策记录 0064）：页面交过去的就是服务那边金样例测试用的那份（service-tools.test.ts 的 goldenSnapshot），
// 变了才再交，服务重启（token 变了）重交。「功能不在就会失败」：快照里少了选择或开着的连接，第一条红；同步不看变化每秒都交，第二条红。

const golden = loadAgentDatasetsGolden()

afterEach(() => {
  serviceSources.set([])
  openSourceIds([])
  setDisplayZone('local')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function controller() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const c = createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
  setDisplayZone(golden.zone as never)
  serviceSources.set(golden.infos)
  c.receiveConnections(
    golden.open.map((source) => ({ ...newConnection({ id: `c-${source}`, provider: source.slice(8) }), on: true })),
  )
  for (const [dataset, source] of Object.entries(golden.choices)) c.setDatasetSource(dataset, source)
  return c
}

describe('同步给服务的来源选择', () => {
  it('跟金样例里服务拿来取数的那份一致：开着的连接、选择、时区、可信度、组件、连接名', async () => {
    const snapshot = datasetSourcesSnapshot(await controller())
    expect(snapshot).toMatchObject({
      open: golden.open,
      gated: [],
      choices: golden.choices,
      zone: golden.zone,
      trust: golden.trust,
      names: golden.names,
      denied: [],
    })
    for (const [shape, views] of Object.entries(golden.views)) expect(snapshot.views[shape]).toEqual(views)
  })

  it('「读界面状态」被拒的自带助手列进 denied（服务把它们的读交回页面，由 guard 回拒绝）', async () => {
    const c = await controller()
    c.registerAgent({ kind: 'builtin', name: 'acme/m1' })
    c.setAgentGrant(agentKey({ kind: 'builtin', name: 'acme/m1' }), { levels: { state: 'deny' } })
    expect(datasetSourcesSnapshot(c).denied).toEqual(['acme/m1'])
  })

  it('变了才再交；服务换了 token 重交；还没收到服务的数据源清单时不交', async () => {
    vi.useFakeTimers()
    const c = await controller()
    const endpoint = vi.spyOn(localService, 'endpoint').mockReturnValue({ url: 'http://127.0.0.1:1', token: 'a' })
    const sent: unknown[] = []
    const stop = startDatasetSourcesSync(
      c,
      {
        syncDatasetSources: (snapshot) => {
          sent.push(snapshot)
          return Promise.resolve({ status: 200 })
        },
      },
      100,
    )
    await vi.advanceTimersByTimeAsync(350)
    expect(sent).toHaveLength(1)
    c.setDatasetSource('cn.indices', 'service:mkt')
    await vi.advanceTimersByTimeAsync(100)
    expect(sent).toHaveLength(2)
    expect(sent[1]).toMatchObject({ choices: { 'cn.indices': 'service:mkt' } })
    endpoint.mockReturnValue({ url: 'http://127.0.0.1:1', token: 'b' })
    await vi.advanceTimersByTimeAsync(100)
    expect(sent).toHaveLength(3)
    stop()
    vi.spyOn(serviceSources, 'received').mockReturnValue(false)
    let early = 0
    const fresh = startDatasetSourcesSync(
      c,
      {
        syncDatasetSources: () => {
          early += 1
          return Promise.resolve({ status: 200 })
        },
      },
      100,
    )
    await vi.advanceTimersByTimeAsync(300)
    fresh()
    expect(early).toBe(0)
  })
})
