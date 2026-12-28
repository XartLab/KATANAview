// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_LADDER } from '@katanaview/market/wire/cn/derived'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { serviceSources } from '../connections/sources/service-sources'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { agentKey } from '../connections/agent/agent-permissions'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { builtinToolHost } from './builtin-tools'

// 自带助手的工具（#1915 第二、三刀）：读一直有，写按权限列、每次经 guard（试穿 / 待确认 / 拒绝），每次调用经 guard，身份是 builtin:<供应商>/<模型>，权限在「连接」里能收回。

async function setup() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const controller = createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
  return { controller, host: builtinToolHost(createAgentApi(controller), controller.agentGrant) }
}

const AGENT = 'anthropic/claude-x'
const KEY = agentKey({ kind: 'builtin', name: AGENT })
const CALLER = { kind: 'builtin' as const, name: AGENT }

describe('自带助手的工具', () => {
  it('默认只有读：state 与 tradeRead 的读，没有任何写；名字合模型的要求', async () => {
    const { host, controller } = await setup()
    for (const agent of [undefined, AGENT]) {
      const names = host.specs(agent).map((spec) => spec.name)
      expect(names).toContain('watchlists')
      expect(names).toContain('ledger_status')
      for (const write of ['addPanel', 'exec', 'watchlist', 'ledger_action', 'execution_submit'])
        expect(names).not.toContain(write)
      expect(names.every((name) => /^[A-Za-z0-9_-]{1,64}$/.test(name))).toBe(true)
    }
    // 登记过、全是默认档：照样没有写
    controller.registerAgent({ kind: 'builtin', name: AGENT })
    expect(host.specs(AGENT).map((spec) => spec.name)).not.toContain('addPanel')
  })

  it('哪项资源开了，那项的写才列出来；收回就不列', async () => {
    const { host, controller } = await setup()
    controller.registerAgent({ kind: 'builtin', name: AGENT })
    controller.setAgentGrant(KEY, { levels: { panels: 'ask', orders: 'ask' } })
    const names = host.specs(AGENT).map((spec) => spec.name)
    expect(names).toEqual(expect.arrayContaining(['addPanel', 'setWorkspace', 'movePanel', 'exec', 'execution_submit']))
    expect(names).not.toContain('watchlist')
    expect(names).not.toContain('ledger_action')
    // 别的 Agent 没开
    expect(host.specs('other/model').map((spec) => spec.name)).not.toContain('addPanel')
    controller.setAgentGrant(KEY, { levels: { panels: 'deny' } })
    expect(host.specs(AGENT).map((spec) => spec.name)).not.toContain('addPanel')
  })

  it('写被拒：协议里的话原样交回，按错误交回，什么都没改', async () => {
    const { host, controller } = await setup()
    const denied = await host.run(CALLER, 'addPanel', ['chart'])
    expect(denied.isError).toBe(true)
    expect(denied.text).toContain('改面板与工作区')
    expect(JSON.parse(denied.text)).toMatchObject({ ok: false, code: 'denied' })
    expect(controller.store.state.trial).toBeNull()
    const order = await host.run(CALLER, 'execution_submit', [
      { account: 'x', instrument: 'y', side: 'buy', type: 'market', qty: '1' },
    ])
    expect(order.isError).toBe(true)
    expect(JSON.parse(order.text)).toMatchObject({ ok: false, code: 'denied' })
  })

  it('先问：改面板是试穿（人接受才存），自选等进待确认（人接受才执行），结果文字交回模型', async () => {
    const { host, controller } = await setup()
    controller.registerAgent({ kind: 'builtin', name: AGENT })
    controller.setAgentGrant(KEY, { levels: { panels: 'ask', watch: 'ask' } })
    const kinds = () =>
      controller.store.state.workspace.workspaces.flatMap((w) =>
        w.layout.panes.flatMap((p) => p.widgets.map((x) => x.kind)),
      )
    const tried = await host.run(CALLER, 'addPanel', ['chart'])
    expect(tried.isError).toBe(false)
    expect(JSON.parse(tried.text)).toMatchObject({ ok: true, status: 'trial' })
    expect(tried.text).toContain('试穿')
    expect(controller.store.state.trial?.agent).toBe(KEY)
    expect(controller.revertTrial().ok).toBe(true)
    expect(kinds()).toEqual([])
    expect((await host.run(CALLER, 'addPanel', ['chart'])).isError).toBe(false)
    expect(controller.acceptTrial().ok).toBe(true)
    expect(kinds()).toEqual(['chart'])

    const before = JSON.stringify(controller.store.state.prefs.watchlists)
    const queued = await host.run(CALLER, 'watchlist', [{ type: 'create', name: 'AI' }])
    expect(JSON.parse(queued.text)).toMatchObject({ ok: true, status: 'pending' })
    expect(queued.text).toContain('等人在界面里确认')
    expect(JSON.stringify(controller.store.state.prefs.watchlists)).toBe(before)
    expect(controller.pendingItems().filter((item) => item.state === 'pending')).toHaveLength(1)
  })

  it('读界面状态默认允许；登记成 builtin:<供应商>/<模型>', async () => {
    const { host, controller } = await setup()
    const result = await host.run(CALLER, 'watchlists', [])
    expect(result.isError).toBe(false)
    expect(controller.agentGrant(KEY)).toBeTruthy()
  })

  it('读交易数据默认拒绝，拒绝的话原样交回；放开后能读；收回后读界面状态也拒绝', async () => {
    const { host, controller } = await setup()
    const denied = await host.run(CALLER, 'ledger_status', [])
    expect(denied.isError).toBe(true)
    expect(denied.text).toContain('读交易数据')
    controller.setAgentGrant(KEY, { levels: { tradeRead: 'allow' } })
    expect((await host.run(CALLER, 'ledger_status', [])).isError).toBe(false)
    controller.setAgentGrant(KEY, { levels: { state: 'deny' } })
    expect((await host.run(CALLER, 'watchlists', [])).isError).toBe(true)
  })

  it('不认识的工具名交回错误，不抛', async () => {
    const { host } = await setup()
    expect(await host.run(CALLER, 'nope', [])).toMatchObject({ isError: true })
  })

  it('MCP 来的命令行 Agent：身份是 cli:<令牌名>，同一道 guard，写默认被拒；工具说明不按权限过滤', async () => {
    const { host, controller } = await setup()
    const cli = { kind: 'cli' as const, name: 'claude-code' }
    // 工具表就是自带助手那一张：读写全列，不看权限（MCP 的表在会话开始时就要给）
    const all = host.allSpecs().map((spec) => spec.name)
    expect(all).toContain('addPanel')
    expect(all).toContain('ledger_status')
    expect(all.length).toBeGreaterThan(host.specs(AGENT).length)
    // 第一次调用照 0018 自动登记，只有读界面状态
    expect((await host.run(cli, 'watchlists', [])).isError).toBe(false)
    expect(controller.agentGrant(agentKey(cli))).toMatchObject({ kind: 'cli', name: 'claude-code' })
    const denied = await host.run(cli, 'addPanel', ['chart'])
    expect(denied.isError).toBe(true)
    expect(JSON.parse(denied.text)).toMatchObject({ ok: false, code: 'denied' })
    // 自带助手的授权键与它不是一个：给 builtin 开了不等于 cli 开了
    expect(agentKey(cli)).toBe('cli:claude-code')
  })
})

// 通用的数据集读（#2378）：自带助手与 MCP 共用同一张工具表，ops.ts 里有 datasets.list / datasets.read，这里两边就自动有 datasets_list / datasets_read。
// 「功能不在就会失败」：把 ops.ts 的 datasets 整块删掉，下面两条立刻红（工具表里没有、调用回「unknown tool」）。
describe('数据集的通用工具', () => {
  afterEach(() => {
    serviceSources.set([])
    vi.restoreAllMocks()
  })

  const ladder = describeDataset(CN_LADDER, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: 'eastmoney', official: false, note: '东方财富公开接口，不是官方' },
  })
  function provideLadder() {
    const capabilities: SourceInfo['capabilities'] = {}
    for (const capability of CAPABILITY_IDS)
      capabilities[capability] =
        capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
    serviceSources.set([
      {
        id: 'ashare',
        venues: ['XSHG'],
        name: 'ashare',
        scope: '',
        note: '',
        firstTime: 0,
        state: 'ready',
        capabilities,
        datasets: [ladder],
      },
    ])
    vi.spyOn(serviceSources, 'query').mockReturnValue(() =>
      Promise.resolve({
        dataset: 'cn.ladder',
        asOf: Date.UTC(2026, 10, 26, 7),
        availableAt: Date.UTC(2026, 10, 26, 7, 5),
        source: { provider: 'eastmoney', fallback: false },
        rows: [{ streak: 3, code: '000001' }],
      }),
    )
  }

  it('自带助手与 MCP 的工具表里都有 datasets_list 与 datasets_read，说明里写明参数与引用的要求；默认就是读，不用开权限', async () => {
    const { host } = await setup()
    for (const names of [host.specs(AGENT), host.specs(undefined), host.allSpecs()]) {
      const byName = Object.fromEntries(names.map((spec) => [spec.name, spec]))
      expect(byName).toHaveProperty('datasets_list')
      // #2773：按品种查遍与数据健康，同一张表生成，两边都有、默认就是读
      expect(byName.datasets_lookup.description).toContain('read-only')
      expect(byName.datasets_lookup.description).toContain('skipped')
      expect(byName.datasets_health.description).toContain('trading days')
      expect(byName.datasets_read.description).toContain('datasets_list')
      expect(byName.datasets_read.description).toContain('source')
      expect(byName.datasets_read.description).toContain('read-only')
    }
    // 旧名字没有保留（不留兼容层）
    expect(host.allSpecs().map((spec) => spec.name)).not.toContain('dataset')
  })

  it('读：返回带数据集编号、来源、数据时刻的 JSON；列表里有这个数据集的字段、来源说明', async () => {
    const { host } = await setup()
    provideLadder()
    const listed = await host.run(CALLER, 'datasets_list', [])
    expect(listed.isError).toBe(false)
    expect(JSON.parse(listed.text)).toMatchObject([
      { id: 'cn.ladder', origin: { provider: 'eastmoney' }, trust: 'platform' },
    ])
    const read = await host.run(CALLER, 'datasets_read', ['cn.ladder', { date: '2026-11-26' }])
    expect(read.isError).toBe(false)
    expect(JSON.parse(read.text)).toMatchObject({
      ok: true,
      dataset: 'cn.ladder',
      source: { provider: 'eastmoney' },
      asOf: Date.UTC(2026, 10, 26, 7),
      rowCount: 1,
      totalRows: 1,
      rows: [{ streak: 3, code: '000001' }],
    })
  })

  it('读界面状态收回后，读数据集也被拒（资源归 state，同一道 guard）', async () => {
    const { host, controller } = await setup()
    provideLadder()
    controller.registerAgent({ kind: 'builtin', name: AGENT })
    controller.setAgentGrant(KEY, { levels: { state: 'deny' } })
    const denied = await host.run(CALLER, 'datasets_read', ['cn.ladder'])
    expect(denied.isError).toBe(true)
    expect(denied.text).toContain('读界面状态')
  })
})
