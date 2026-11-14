// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { agentKey } from '../connections/agent-permissions'
import { WORKSPACE_STORAGE_KEY, emptyWorkspaceState, serializeWorkspaceState } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { builtinToolHost } from './builtin-tools'

// 自带助手的工具（#1915 第二刀）：只有读，每次调用经 guard，身份是 builtin:<供应商>/<模型>，权限在「连接」里能收回。

async function setup() {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const controller = createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
  return { controller, host: builtinToolHost(createAgentApi(controller)) }
}

const AGENT = 'anthropic/claude-x'
const KEY = agentKey({ kind: 'builtin', name: AGENT })

describe('自带助手的工具', () => {
  it('只有读：state 与 tradeRead 的读，没有任何写；名字合模型的要求', async () => {
    const { host } = await setup()
    const names = host.specs().map((spec) => spec.name)
    expect(names).toContain('watchlists')
    expect(names).toContain('ledger_status')
    expect(names).not.toContain('panel')
    expect(names.every((name) => /^[A-Za-z0-9_-]{1,64}$/.test(name))).toBe(true)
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
