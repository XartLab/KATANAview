// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { agentKey } from '../connections/agent-permissions'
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
    const denied = await host.run(AGENT, 'addPanel', ['chart'])
    expect(denied.isError).toBe(true)
    expect(denied.text).toContain('改面板与工作区')
    expect(JSON.parse(denied.text)).toMatchObject({ ok: false, code: 'denied' })
    expect(controller.store.state.trial).toBeNull()
    const order = await host.run(AGENT, 'execution_submit', [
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
    const tried = await host.run(AGENT, 'addPanel', ['chart'])
    expect(tried.isError).toBe(false)
    expect(JSON.parse(tried.text)).toMatchObject({ ok: true, status: 'trial' })
    expect(tried.text).toContain('试穿')
    expect(controller.store.state.trial?.agent).toBe(KEY)
    expect(controller.revertTrial().ok).toBe(true)
    expect(kinds()).toEqual([])
    expect((await host.run(AGENT, 'addPanel', ['chart'])).isError).toBe(false)
    expect(controller.acceptTrial().ok).toBe(true)
    expect(kinds()).toEqual(['chart'])

    const before = JSON.stringify(controller.store.state.prefs.watchlists)
    const queued = await host.run(AGENT, 'watchlist', [{ type: 'create', name: 'AI' }])
    expect(JSON.parse(queued.text)).toMatchObject({ ok: true, status: 'pending' })
    expect(queued.text).toContain('等人在界面里确认')
    expect(JSON.stringify(controller.store.state.prefs.watchlists)).toBe(before)
    expect(controller.pendingItems().filter((item) => item.state === 'pending')).toHaveLength(1)
  })

  it('读界面状态默认允许；登记成 builtin:<供应商>/<模型>', async () => {
    const { host, controller } = await setup()
    const result = await host.run(AGENT, 'watchlists', [])
    expect(result.isError).toBe(false)
    expect(controller.agentGrant(KEY)).toBeTruthy()
  })

  it('读交易数据默认拒绝，拒绝的话原样交回；放开后能读；收回后读界面状态也拒绝', async () => {
    const { host, controller } = await setup()
    const denied = await host.run(AGENT, 'ledger_status', [])
    expect(denied.isError).toBe(true)
    expect(denied.text).toContain('读交易数据')
    controller.setAgentGrant(KEY, { levels: { tradeRead: 'allow' } })
    expect((await host.run(AGENT, 'ledger_status', [])).isError).toBe(false)
    controller.setAgentGrant(KEY, { levels: { state: 'deny' } })
    expect((await host.run(AGENT, 'watchlists', [])).isError).toBe(true)
  })

  it('不认识的工具名交回错误，不抛', async () => {
    const { host } = await setup()
    expect(await host.run(AGENT, 'nope', [])).toMatchObject({ isError: true })
  })
})
