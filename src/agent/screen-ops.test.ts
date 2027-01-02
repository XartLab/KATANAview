// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { agentKey } from '../connections/agent/agent-permissions'
import { activateLocale } from '../i18n/i18n'
import {
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
} from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { computeScreenDiff, guardReason, type ScreenViewResult } from './screen-ops'

function memory(): StoragePort {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

async function setup(
  levels: { state?: 'allow' | 'deny'; panels?: 'allow' | 'ask' | 'deny' } = { state: 'allow', panels: 'allow' },
  scope?: 'all' | string[],
) {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const controller = createConsoleController(memory(), ledger)
  const wsId = controller.store.state.workspace.activeWorkspaceId
  controller.addWidget(wsId, controller.activeWorkspace().layout.focusedPaneId, 'chart')
  const api = createAgentApi(controller)
  const agent = api.connect({ kind: 'script', name: 'keypad-test' })
  controller.setAgentGrant(agentKey({ kind: 'script', name: 'keypad-test' }), { levels, scope })
  return { controller, agent, wsId }
}

function fakeEl({
  tagName = 'BUTTON',
  role = '',
  type = '',
  ancestors = [],
}: {
  tagName?: string
  role?: string
  type?: string
  ancestors?: string[]
}): HTMLElement {
  const el = {
    tagName,
    type,
    getAttribute: (name: string) => (name === 'role' ? role || null : null),
    closest: (selector: string) => (ancestors.some((cls) => selector.includes(cls)) ? ({} as HTMLElement) : null),
  }
  return Object.assign(el) as HTMLElement
}

beforeAll(() => activateLocale('zh-CN'))

describe('screen.view 与 screen.press 权限、范围、差分与安全护栏', () => {
  it('无 DOM 环境返回工作区结构与清晰提示，press 返回 no-dom', async () => {
    const { agent } = await setup()
    const snap = agent.screen.view()
    expect(snap.visible).toBe(true)
    expect(snap.where?.focusedPanel?.kind).toBe('chart')
    expect(snap.keys).toEqual([])
    const pressed = await agent.screen.press(1, { rev: snap.rev })
    expect(pressed).toMatchObject({ ok: false, code: 'no-dom' })
  })

  it('权限为 ask 时 screen.press 进入待确认队列而非试穿；为 deny 时被拒', async () => {
    const askEnv = await setup({ state: 'allow', panels: 'ask' })
    const queued = askEnv.agent.screen.press(1)
    expect(queued).toMatchObject({ ok: true, status: 'pending' })

    const denyEnv = await setup({ state: 'allow', panels: 'deny' })
    const denied = denyEnv.agent.screen.press(1)
    expect(denied).toMatchObject({ ok: false, code: 'denied' })
  })

  it('尊重工作区范围：活动工作区在范围外时拒绝读取与按键', async () => {
    const { agent } = await setup({ state: 'allow', panels: 'allow' }, ['other-workspace'])
    const snap = agent.screen.view()
    expect(snap.visible).toBe(false)
    expect(snap.where).toBeNull()
    const res = await agent.screen.press(1, { rev: snap.rev })
    expect(res).toMatchObject({ ok: false, code: 'denied' })
  })

  it('安全护栏拦住下单、撤单、平仓、交易锁、急停、待确认、试穿、Agent 权限、MCP 令牌与密钥输入', () => {
    expect(guardReason(fakeEl({ ancestors: ['.kc-ot-gos'] }), '买入 1 BTC', 'panel:下单')).toBe(
      'human-only:order-execution',
    )
    expect(guardReason(fakeEl({}), '全部撤单', 'panel:订单')).toBe('human-only:order-execution')
    expect(guardReason(fakeEl({}), '市价平仓', 'panel:持仓')).toBe('human-only:order-execution')
    expect(guardReason(fakeEl({ ancestors: ['.kc-trade-lock'] }), '交易锁', 'topbar')).toBe('human-only:trade-lock')
    expect(guardReason(fakeEl({ ancestors: ['estop'] }), '急停', 'topbar')).toBe('human-only:estop')
    expect(guardReason(fakeEl({ ancestors: ['.kc-pending-list'] }), '接受', 'dialog:待确认')).toBe(
      'human-only:pending-approval',
    )
    expect(guardReason(fakeEl({ ancestors: ['.kc-trial-bar'] }), '接受', 'workspace')).toBe('human-only:trial-approval')
    expect(guardReason(fakeEl({ ancestors: ['.kc-agent-rows'] }), '允许', 'dialog:连接')).toBe(
      'human-only:agent-permissions',
    )
    expect(guardReason(fakeEl({}), '发令牌', 'panel:MCP 令牌')).toBe('human-only:mcp-tokens')
    expect(guardReason(fakeEl({ tagName: 'INPUT', type: 'password' }), 'API Secret', 'dialog:连接')).toBe(
      'human-only:secrets-or-live-account',
    )

    // 普通导航、菜单与只读页签放行
    expect(guardReason(fakeEl({}), '新建', 'topbar')).toBeNull()
    expect(guardReason(fakeEl({ role: 'tab' }), '订单', 'panel:订单')).toBeNull()
    expect(guardReason(fakeEl({}), '运行回测', 'panel:策略编辑器')).toBeNull()
  })

  it('computeScreenDiff 精确报出弹窗、数字与按键状态变化，无变化时 anyChange 为 false', () => {
    const base: ScreenViewResult = {
      rev: 1,
      visible: true,
      where: {
        workspaceId: 'w1',
        workspaceName: '默认',
        market: 'crypto',
        focusedPaneId: 'p1',
        focusedPanel: { id: 'w-chart', kind: 'chart', title: 'K 线' },
        panes: [{ paneId: 'p1', focused: true, activePanel: 'K 线', tabs: ['K 线'] }],
        overlays: [],
      },
      subject: { symbol: 'BTCUSDT', timeframe: '1h', strategy: null, account: null, activeTabs: ['K 线'] },
      numbers: [{ kind: 'metric', zone: 'panel:K 线', text: '98000' }],
      keys: [{ n: 1, kind: 'button', label: '新建', zone: 'topbar', expanded: false }],
      totalKeys: 1,
      truncated: false,
    }
    expect(computeScreenDiff(base, { ...base, rev: 2 }).anyChange).toBe(false)

    const next: ScreenViewResult = {
      ...base,
      rev: 2,
      where: { ...base.where!, overlays: [{ role: 'menu', label: '新建' }] },
      numbers: [{ kind: 'metric', zone: 'panel:K 线', text: '98500' }],
      keys: [
        { n: 1, kind: 'menuitem', label: '新面板', zone: 'menu:新建' },
        { n: 2, kind: 'button', label: '新建', zone: 'topbar', expanded: true },
      ],
      totalKeys: 2,
    }
    const diff = computeScreenDiff(base, next)
    expect(diff.anyChange).toBe(true)
    expect(diff.overlaysAdded).toEqual(['menu:新建'])
    expect(diff.numbersAdded).toEqual([{ kind: 'metric', zone: 'panel:K 线', text: '98500' }])
    expect(diff.keysAdded.map((k) => k.label)).toEqual(['新面板'])
    expect(diff.keysStateChanged).toHaveLength(1)
    expect(diff.keysStateChanged[0].after.expanded).toBe(true)
  })
})
