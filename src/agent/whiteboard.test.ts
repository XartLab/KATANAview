// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { agentKey } from '../connections/agent/agent-permissions'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { activateLocale } from '../i18n/i18n'
import {
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
} from '../workspace/model'
import type { PanelAction } from '../panels/kit/types'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'

// 白板的底线：Agent 只能提建议（propose）；改画布、接受、拒绝只给人；建议没接受之前不进正式元素。
beforeAll(() => activateLocale('zh-CN'))

async function setup() {
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const storage: StoragePort = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const controller = createConsoleController(storage, ledger)
  const api = createAgentApi(controller)
  const agent = api.connect({ kind: 'script', name: 'a' })
  controller.setAgentGrant(agentKey({ kind: 'script', name: 'a' }), {
    levels: { state: 'allow', panels: 'allow' },
    scope: 'all',
  })
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const widgetId = controller.addWidget(workspaceId, controller.activeWorkspace().layout.focusedPaneId, 'whiteboard')!
  return { controller, agent, widgetId }
}

const rect = { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 80, height: 40 }

describe('研究白板的 Agent 接口', () => {
  it('propose 只进建议；read 读到来源；人接受后才变正式元素', async () => {
    const { controller, agent, widgetId } = await setup()
    const proposed = agent.exec(widgetId, { type: 'whiteboard', op: 'propose', elements: [rect], title: '支撑位' }) as {
      ok: boolean
      id: string
    }
    expect(proposed.ok).toBe(true)
    const read = agent.whiteboard(widgetId) as { elements: unknown[]; proposals: { by: string; accepted: boolean }[] }
    expect(read.elements).toEqual([])
    expect(read.proposals).toMatchObject([{ by: 'script:a', accepted: false }])

    expect(
      controller.panelAction(widgetId, { type: 'whiteboard', op: 'accept', id: proposed.id, elements: [rect] }),
    ).toMatchObject({ ok: true })
    const after = agent.whiteboard(widgetId) as { elements: { id: string }[]; proposals: unknown[] }
    expect(after.elements.map((e) => e.id)).toEqual(['r1'])
    expect(after.proposals).toEqual([])
  })

  it('Agent 不能直接改画布，也不能自己接受或拒绝', async () => {
    const { agent, widgetId } = await setup()
    const proposed = agent.exec(widgetId, { type: 'whiteboard', op: 'propose', elements: [rect] }) as { id: string }
    const attempts: PanelAction[] = [
      { type: 'whiteboard', op: 'set', elements: [rect] },
      { type: 'whiteboard', op: 'accept', id: proposed.id, elements: [rect] },
      { type: 'whiteboard', op: 'reject', id: proposed.id },
    ]
    for (const action of attempts)
      expect(agent.exec(widgetId, action)).toMatchObject({ ok: false, message: expect.stringContaining('只能提建议') })
    const read = agent.whiteboard(widgetId) as { elements: unknown[]; proposals: unknown[] }
    expect(read.elements).toEqual([])
    expect(read.proposals).toHaveLength(1)
  })

  it('不是白板的面板：动作失败、read 返回 null', async () => {
    const { controller, agent } = await setup()
    const workspaceId = controller.store.state.workspace.activeWorkspaceId
    const chart = controller.addWidget(workspaceId, controller.activeWorkspace().layout.focusedPaneId, 'chart')!
    expect(agent.exec(chart, { type: 'whiteboard', op: 'propose', elements: [rect] })).toMatchObject({ ok: false })
    expect(agent.whiteboard(chart)).toBeNull()
  })
})
