// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import 'fake-indexeddb/auto'
import { RSI_SCRIPT } from '../analysis/script/golden-scripts'
import { agentKey, RESOURCE_INFO, RESOURCES, type Level, type Levels } from '../connections/agent/agent-permissions'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import { summarizeDenials } from '../connections/agent/agent-denials'
import { activateLocale, i18n } from '../i18n/i18n'
import { messageId } from '../i18n/message-id'
import { log } from '../logging/log'
import {
  emptyWorkspaceState,
  findWidget,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
  type StoragePort,
} from '../workspace/model'
import { createConsoleController, type ConsoleController } from '../workspace/store'
import { createWindowLocks, type WindowLocks } from '../workspace/window-locks'
import { createAgentApi } from './bridge'
import { publishCapabilities } from '../connections/connect/connection-capabilities'
import { AgentDenied } from './gate'
import { ANALYSIS_DEFINITIONS } from '../connections/agent/agent-trust'
import { ExternalReason } from '../shell/connections/ExternalReason'
import { I18nProvider } from '@lingui/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { OPS, type Spec, type SpecTree } from './ops'

// 权限的关口（决策记录 0018）：每个调用 × 它那项资源的每一档，都有一条断言；再加范围、先问、收回即生效、只看自己的记录。
// 「功能不在就会失败」：把 guard 里的判权限去掉，矩阵里的拒绝、先问两类断言立刻红。

const memory = (): StoragePort => {
  // 从两个空格子的工作区起步（用例往当前格里加图表），不是首屏的默认工作区。
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

async function setup({ locks }: { locks?: WindowLocks } = {}) {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ledger.ready
  const storage = memory()
  const controller = createConsoleController(storage, ledger, undefined, locks ? { locks } : undefined)
  const api = createAgentApi(controller)
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const widgetId = controller.addWidget(workspaceId, controller.activeWorkspace().layout.focusedPaneId, 'chart')!
  const connect = (name = 'a', levels: Partial<Levels> = {}, scope?: 'all' | string[]) => {
    const agent = api.connect({ kind: 'script', name })
    controller.setAgentGrant(agentKey({ kind: 'script', name }), { levels, scope })
    return agent
  }
  return { controller, api, connect, workspaceId, widgetId, storage }
}

const flatten = (tree: SpecTree, path: string[] = []): [string, Spec][] =>
  Object.entries(tree).flatMap(([name, node]) =>
    typeof (node as Spec).kind === 'string'
      ? [[[...path, name].join('.'), node as Spec]]
      : flatten(node as SpecTree, [...path, name]),
  )

/**
 * 每个调用的一组样本参数，和「先问」档下它是试穿（trial：改当前工作区的面板，决策记录 0037）、排进通用待确认（queued）
 * 还是直接执行（ran：订单、台账补录自己有待确认）。
 */
const SAMPLES = (widgetId: string): Record<string, { args: unknown[]; ask?: 'trial' | 'queued' | 'ran' }> => ({
  describe: { args: [] },
  catalog: { args: [] },
  schema: { args: ['chart'] },
  widget: { args: [widgetId] },
  whiteboard: { args: [widgetId] },
  whiteboardImage: { args: [widgetId] },
  watchlists: { args: [] },
  symbolFavorites: { args: [] },
  alerts: { args: [] },
  displayZone: { args: [] },
  replyLanguage: { args: [] },
  'i18n.lookup': { args: ['界面语言'] },
  'packs.list': { args: [] },
  'packs.get': { args: ['macro-calendar'] },
  'datasets.list': { args: [] },
  'datasets.read': { args: ['sim.movers'] },
  'datasets.lookup': { args: ['600519'] },
  'datasets.health': { args: [] },
  'market.search': { args: ['600519'] },
  'market.bars': { args: ['600519', { count: 20 }] },
  'scripts.list': { args: [] },
  'scripts.read': { args: ['missing'] },
  'scripts.write': { args: [{ name: 'test', code: 'indicator("test")', why: 'baseline' }], ask: 'queued' },
  'scripts.run': { args: [{ id: 'missing', symbol: '600519', period: '1d', count: 20 }] },
  'scripts.judge': { args: [{ id: 'missing', at: 1, useful: false, why: 'test' }], ask: 'queued' },
  history: { args: [] },
  pending: { args: [] },
  permissions: { args: [] },
  addPanel: { args: ['chart'], ask: 'trial' },
  setWorkspace: { args: [{ layout: { panels: [{ kind: 'chart' }] } }], ask: 'trial' },
  movePanel: { args: [widgetId, { paneId: 'p2', zone: 'center' }], ask: 'trial' },
  closePanel: { args: [widgetId], ask: 'trial' },
  closePane: { args: ['p2'], ask: 'trial' },
  maximizePane: { args: ['p2'], ask: 'trial' },
  arrangeCharts: { args: ['2-cols'], ask: 'trial' },
  // 样本工作区是空白新建的、没有来源：不能恢复，原样退回（能恢复时的试穿见「布局」）。
  restoreLayout: { args: [], ask: 'ran' },
  // 不存在的工作区不进待确认，直接退回；切到别的工作区的「先问」见下面「布局」。
  switchWorkspace: { args: ['nope'], ask: 'ran' },
  exec: { args: [widgetId, { type: 'tool', id: 'screenshot', hidden: true }], ask: 'trial' },
  watchlist: { args: [{ type: 'create', name: '主力' }], ask: 'queued' },
  symbolFavorite: { args: [{ type: 'set', base: 'BTC', on: true }], ask: 'queued' },
  alert: {
    args: [{ type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 100, repeat: 'once' }],
    ask: 'queued',
  },
  'ledger.status': { args: [] },
  'ledger.export': { args: [] },
  'ledger.read': { args: [{ kind: 'accounts' }] },
  'ledger.action': { args: [{ type: 'account.create', name: '手工', currency: 'USDT' }], ask: 'queued' },
  'risk.status': { args: [] },
  'execution.search': { args: ['BTC'] },
  'execution.requestPaperCycle': { args: ['nope', 'ETHUSDT.OKX', '0.01', '1500'], ask: 'queued' },
  'execution.requestCancel': { args: ['nope', 'nope'], ask: 'queued' },
  'execution.requestClose': { args: ['nope', 'nope', '1'], ask: 'queued' },
  'execution.connections': { args: [] },
  'execution.status': { args: [] },
  'execution.orders': { args: [] },
  'execution.positions': { args: [] },
  'execution.submit': {
    args: [{ account: 'nope', instrument: 'SIM1USDT-PERP.SIM', side: 'buy', type: 'market', qty: '1' }],
    ask: 'ran',
  },
})

const kindOf = (result: unknown): 'denied' | 'trial' | 'queued' | 'ran' => {
  const r = result as { ok?: boolean; code?: string; status?: string }
  return r?.code === 'denied' ? 'denied' : r?.status === 'pending' ? 'queued' : r?.status === 'trial' ? 'trial' : 'ran'
}

const scriptLayer = { type: 'addLayer', ref: 'script', script: JSON.stringify(RSI_SCRIPT) } as const
const trialReason = (controller: ConsoleController) =>
  renderToStaticMarkup(
    createElement(
      I18nProvider,
      { i18n },
      createElement(ExternalReason, { ids: controller.store.state.trial?.external }),
    ),
  )

beforeAll(() => activateLocale('zh-CN'))
beforeEach(() => log.clear())

describe('window.katana 的形状', () => {
  it('页面上只有 version 和 connect，没有不带身份的调用', async () => {
    const { api } = await setup()
    expect(Object.keys(api).sort()).toEqual(['connect', 'version'])
  })

  it('connect 要身份：缺 kind、缺名字、名字不合法都抛', async () => {
    const { api } = await setup()
    expect(() => api.connect(undefined as never)).toThrow(TypeError)
    expect(() => api.connect({ kind: 'script', name: '' })).toThrow(/名字/)
    expect(() => api.connect({ kind: 'robot' as never, name: 'x' })).toThrow(/kind/)
    expect(() => api.connect({ kind: 'script', name: '<script>' })).toThrow(/name/)
  })

  it('第一次连上来登记一条，默认档只能读界面状态；再连不重复登记', async () => {
    const { api, controller } = await setup()
    const agent = api.connect({ kind: 'openalice', name: 'ws-7', session: 's1' })
    expect(agent.identity).toMatchObject({ key: 'openalice:ws-7', session: 's1' })
    const grant = controller.agentGrant('openalice:ws-7')!
    expect(RESOURCES.filter((resource) => grant.levels[resource] !== 'deny')).toEqual(['state'])
    expect(grant.scope).toBe('all')
    api.connect({ kind: 'openalice', name: 'ws-7', session: 's2' })
    expect(Object.keys(controller.store.state.prefs.agentPermissions.agents)).toEqual(['openalice:ws-7'])
  })

  it('句柄上的调用和操作表一一对应，样本表也一个不漏', async () => {
    const { connect, widgetId } = await setup()
    const names = flatten(OPS).map(([name]) => name)
    const handle = connect()
    const present = (tree: object, path: string[] = []): string[] =>
      Object.entries(tree).flatMap(([key, value]) =>
        key === 'identity'
          ? []
          : typeof value === 'function'
            ? [[...path, key].join('.')]
            : present(value, [...path, key]),
      )
    expect(present(handle).sort()).toEqual([...names].sort())
    expect(Object.keys(SAMPLES(widgetId)).sort()).toEqual([...names].sort())
  })
})

describe('权限矩阵：每个调用 × 它那项资源的每一档', () => {
  for (const [name, spec] of flatten(OPS)) {
    if (spec.kind === 'own') {
      it(`${name}：自己的记录 / 待确认 / 权限，什么档都放行`, async () => {
        const { connect, widgetId } = await setup()
        const agent = connect('a', { state: 'deny' })
        const call = name.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], agent) as (
          ...a: unknown[]
        ) => unknown
        expect(() => call(...SAMPLES(widgetId)[name].args)).not.toThrow()
      })
      continue
    }
    for (const level of RESOURCE_INFO[spec.resource].levels) {
      it(`${name}（${spec.resource} = ${level}）`, async () => {
        const { connect, widgetId } = await setup()
        const agent = connect('a', {
          ...(name === 'execution.requestPaperCycle' ? { tradeRead: 'allow' } : {}),
          [spec.resource]: level,
        })
        const sample = SAMPLES(widgetId)[name]
        const call = name.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], agent) as (
          ...a: unknown[]
        ) => unknown
        if (spec.kind === 'read') {
          if (level === 'deny') expect(() => call(...sample.args)).toThrow(AgentDenied)
          else expect(() => call(...sample.args)).not.toThrow()
          return
        }
        const outcome = kindOf(call(...sample.args))
        expect(outcome).toBe(level === 'deny' ? 'denied' : level === 'ask' ? (sample.ask ?? 'ran') : 'ran')
      })
    }
  }

  it('读界面状态之外的资源默认全拒：新 Agent 什么都改不了，被拒的话里写明缺哪项', async () => {
    const { api, widgetId } = await setup()
    const agent = api.connect({ kind: 'script', name: 'fresh' })
    expect(agent.describe().workspaces).toHaveLength(1)
    const denied = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    expect(denied).toMatchObject({ ok: false, code: 'denied' })
    expect((denied as { message: string }).message).toContain('改面板与工作区')
    expect(() => agent.ledger.read({ kind: 'accounts' })).toThrow(/读交易数据/)
  })
})

describe('被拒的日志', () => {
  it('写明挡住它的资源和原因，设置里据此提示开启；开启以后不再提示', async () => {
    const { api, controller, widgetId } = await setup()
    const agent = api.connect({ kind: 'script', name: 'seen' })
    const key = 'script:seen'
    agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    expect(() => agent.ledger.read({ kind: 'accounts' })).toThrow()
    const logged = log
      .entries()
      .map((entry) => entry.data as { agent?: string; denied?: true; resource?: string; reason?: string })
      .filter((data) => data?.agent === key && data.denied)
    expect(logged.map((data) => [data.resource, data.reason])).toEqual([
      ['panels', 'resource'],
      ['tradeRead', 'resource'],
    ])
    const grant = () => controller.agentGrant(key)!
    expect(summarizeDenials(log.entries(), key, grant()).resources.map((item) => item.resource)).toEqual([
      'panels',
      'tradeRead',
    ])
    controller.setAgentGrant(key, { levels: { panels: 'ask' } })
    expect(summarizeDenials(log.entries(), key, grant())).toMatchObject({
      total: 2,
      resources: [{ resource: 'tradeRead', count: 1 }],
    })
  })

  it('超出范围的被拒记成 scope，跨工作区的记成 cross', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('scoped', { panels: 'allow' }, ['nowhere'])
    agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    agent.exec(widgetId, { type: 'template', op: 'add', name: 'T' })
    const reasons = log
      .entries()
      .map((entry) => entry.data as { agent?: string; denied?: true; reason?: string })
      .filter((data) => data?.agent === 'script:scoped' && data.denied)
      .map((data) => data.reason)
    expect(reasons).toEqual(['scope', 'cross'])
    expect(summarizeDenials(log.entries(), 'script:scoped', controller.agentGrant('script:scoped')!).scope).toBe(2)
  })
})

describe('先问', () => {
  // 改的是当前工作区的面板会试穿（见下面「试穿」）；这几条改的面板在切走了的工作区里，照旧进待确认。
  it('不立刻执行；人接受后才执行，日志里记「人已确认」；Agent 用 pending() 看结果', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('a', { panels: 'ask' })
    controller.createWorkspace('elsewhere')
    const queued = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true }) as {
      id: string
      status: string
    }
    expect(queued.status).toBe('pending')
    expect(controller.proposals.store.state.items[0].summary).toContain('screenshot')
    // 还没改
    expect((agent.widget(widgetId) as { toolbar: { hidden: string[] } }).toolbar.hidden).toEqual([])
    expect(agent.pending()).toMatchObject([{ kind: 'action', state: 'pending', resource: 'panels', agent: 'script:a' }])

    expect(controller.proposals.accept(queued.id)).toMatchObject({ ok: true })
    expect((agent.widget(widgetId) as { toolbar: { hidden: string[] } }).toolbar.hidden).toEqual(['screenshot'])
    expect(agent.pending()).toMatchObject([{ state: 'accepted' }])
    expect(
      agent.history().map((entry) => ('approved' in entry ? 'approved' : 'queued' in entry ? 'queued' : 'ran')),
    ).toEqual(['queued', 'approved'])
  })

  it('人拒绝：什么也没改，Agent 看到拒绝的原因', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('a', { panels: 'ask' })
    controller.createWorkspace('elsewhere')
    const queued = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true }) as { id: string }
    controller.proposals.reject(queued.id, '不用')
    expect((agent.widget(widgetId) as { toolbar: { hidden: string[] } }).toolbar.hidden).toEqual([])
    expect(agent.pending()).toMatchObject([{ state: 'rejected', outcome: '不用' }])
  })

  it('接受时目标已经没了：记成拒绝并写明原因，不抛', async () => {
    const { connect, controller, widgetId, workspaceId } = await setup()
    const agent = connect('a', { panels: 'ask' })
    controller.createWorkspace('elsewhere')
    const queued = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true }) as { id: string }
    controller.activateWorkspace(workspaceId)
    const pane = controller.activeWorkspace().layout.panes.find((p) => p.widgets.some((w) => w.id === widgetId))!
    controller.closeWidgetTab(workspaceId, pane.id, 0)
    expect(controller.proposals.accept(queued.id)).toMatchObject({ ok: false, message: '面板不存在' })
    expect(agent.pending()).toMatchObject([{ state: 'rejected', outcome: '面板不存在' }])
  })

  it('权限收回：这个 Agent 在这项资源上还在等的，一并标成拒绝；别的资源、别的 Agent 的不动', async () => {
    const { connect, controller, widgetId } = await setup()
    const a = connect('a', { panels: 'ask', watch: 'ask' })
    const b = connect('b', { panels: 'ask' })
    controller.createWorkspace('elsewhere')
    a.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    a.watchlist({ type: 'create', name: 'x' })
    b.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    controller.setAgentGrant('script:a', { levels: { panels: 'deny' } })
    expect(
      a
        .pending()
        .map((item) => [item.resource, item.state, item.outcome])
        .sort((x, y) => String(x).localeCompare(String(y))),
    ).toEqual([
      ['panels', 'rejected', '权限被收回'],
      ['watch', 'pending', ''],
    ])
    expect(b.pending()).toMatchObject([{ state: 'pending' }])
  })

  it('模拟计划排队前检查读交易权限，不查账户名称', async () => {
    const { controller, connect } = await setup()
    const agent = connect('a', { orders: 'ask', tradeRead: 'deny' })
    using read = vi.spyOn(controller.ledger, 'queryAll')
    const result = await agent.execution.requestPaperCycle('id', 'ETHUSDT.OKX', '0.01', '90')
    expect(read).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false, code: 'denied', message: expect.stringContaining('读交易数据') })
    expect(controller.proposals.store.state.items).toEqual([])
  })

  it('连接诊断遵守读交易权限，不改账户与交易锁', async () => {
    const { controller, connect } = await setup()
    const locked = controller.execution.store.state.locked
    const stop = publishCapabilities(controller, [
      {
        provider: 'okx',
        env: 'demo',
        venues: ['OKX'],
        preferred: false,
        market: { state: 'connected' },
        account: { state: 'missingCredentials' },
        trading: { state: 'unconfigured' },
      },
    ])
    const denied = connect('no-access', { tradeRead: 'deny' })
    expect(() => denied.execution.connections()).toThrow(AgentDenied)
    const agent = connect('read-only', { tradeRead: 'allow' })
    expect(agent.execution.connections()).toMatchObject({
      locked,
      connections: [{ provider: 'okx', preferred: false, account: { state: 'missingCredentials' } }],
    })
    stop()
    expect(agent.execution.connections()).toEqual({ locked, connections: [] })
  })

  it('台账：成交补录自己进待确认批次（带上是哪个 Agent）；开账户、加品种、写备注走通用待确认', async () => {
    const { connect, controller } = await setup()
    const agent = connect('a', { ledgerWrite: 'ask', tradeRead: 'allow' })
    const made = agent.ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }) as {
      status: string
      id: string
    }
    expect(made.status).toBe('pending')
    expect(agent.ledger.read({ kind: 'accounts' })).toEqual([])
    expect(controller.proposals.accept(made.id)).toMatchObject({ ok: true })
    const account = (agent.ledger.read({ kind: 'accounts' }) as { id: string }[])[0].id
    agent.ledger.action({
      type: 'instrument.upsert',
      spec: { ref: 'P@t', kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', qtyStep: '1' },
    })
    expect(agent.pending().filter((item) => item.state === 'pending')).toHaveLength(1)

    expect(
      controller.proposals.accept(controller.proposals.store.state.items.find((item) => item.state === 'pending')!.id),
    ).toMatchObject({ ok: true })
    const added = agent.ledger.action({
      type: 'trade.add',
      account,
      trades: [{ instrument: 'P@t', side: 'buy', qty: '1', price: '100', time: Date.now() - 60_000 }],
    }) as { batchId?: string }
    expect(added.batchId).toBeDefined()
    expect(agent.pending()).toContainEqual(
      expect.objectContaining({ kind: 'batch', state: 'pending', agent: 'script:a' }),
    )
    // 别的 Agent 看不到
    expect(connect('b').pending()).toEqual([])
  })

  it('订单：先问就是 Gateway 的待确认订单，带上是哪个 Agent', async () => {
    const { connect } = await setup()
    const agent = connect('a', { orders: 'ask' })
    const result = await agent.execution.submit({
      account: 'x',
      instrument: 'y',
      side: 'buy',
      type: 'market',
      qty: '1',
    })
    expect(result).toMatchObject({ ok: false }) // 默认控制器没连上本机服务，命令被拒（订单的校验在服务里，见 trading-protocol 测试）
    expect(kindOf(result)).toBe('ran')
  })
})

describe('试穿（决策记录 0037）', () => {
  const hiddenTools = (controller: ConsoleController, widgetId: string) =>
    findWidget(controller.store.state.workspace, widgetId)?.widget.config.toolbar?.hidden ?? []
  /** 存档里的样子：用同一份存储新开一个控制器（等于刷新页面）。 */
  const reloaded = (storage: StoragePort) => createConsoleController(storage)

  it.each([
    ['describe', scriptLayer],
    ['widget', { type: 'addLayer', ref: 'pine', script: '//@version=5\nindicator("Close")\nplot(close)' }],
  ] as const)('%s 读回自己写在人的图上、未核对的脚本，允许改面板也要接受才存档（#2304）', async (read, layer) => {
    const { connect, api, controller, widgetId, storage } = await setup()
    const agent = connect('a', { panels: 'allow' })
    expect(agent.exec(widgetId, layer)).toMatchObject({ ok: true })
    const next = api.connect({ kind: 'script', name: 'a', session: 'next' })
    if (read === 'describe') next.describe()
    else next.widget(widgetId)

    const tried = next.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    expect(tried).toMatchObject({ ok: true, status: 'trial', message: expect.stringContaining('读过外部内容') })
    expect(trialReason(controller)).toContain('读过外部内容：指标脚本')
    expect(hiddenTools(controller, widgetId)).toEqual(['screenshot'])
    expect(hiddenTools(reloaded(storage), widgetId)).toEqual([])
    expect(controller.acceptTrial()).toMatchObject({ ok: true })
    expect(hiddenTools(reloaded(storage), widgetId)).toEqual(['screenshot'])
  })

  it('改当前工作区的面板：立刻画出来、带标记，存档里还没有；人接受才存进去', async () => {
    const { connect, controller, widgetId, storage } = await setup()
    const agent = connect('a', { panels: 'ask' })
    const tried = agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    expect(tried).toMatchObject({ ok: true, status: 'trial' })
    expect(hiddenTools(controller, widgetId)).toEqual(['screenshot'])
    expect(controller.store.state.trial).toMatchObject({ agent: 'script:a', changes: 1, marked: [widgetId] })
    expect(hiddenTools(reloaded(storage), widgetId)).toEqual([])
    expect(controller.proposals.store.state.items).toEqual([])

    expect(controller.acceptTrial()).toMatchObject({ ok: true })
    expect(controller.store.state.trial).toBeNull()
    expect(hiddenTools(reloaded(storage), widgetId)).toEqual(['screenshot'])
    expect(agent.history().map((entry) => entry.trial)).toEqual([true])
  })

  it('指标模板：存、删改的是个人偏好，进待确认不试穿；套用只改这张图，照常试穿', async () => {
    const { connect, controller, widgetId } = await setup()
    const templates = () => controller.store.state.prefs.indicatorTemplates.map((item) => item.name)
    controller.panelAction(widgetId, { type: 'addLayer', ref: 'rsi' })
    controller.panelAction(widgetId, { type: 'indicatorTemplate', op: 'save', name: '原有' })
    const agent = connect('a', { panels: 'ask' })
    expect(agent.exec(widgetId, { type: 'indicatorTemplate', op: 'save', name: '新的' })).toMatchObject({
      status: 'pending',
    })
    expect(agent.exec(widgetId, { type: 'indicatorTemplate', op: 'delete', name: '原有' })).toMatchObject({
      status: 'pending',
    })
    expect(controller.store.state.trial).toBeNull()
    expect(templates()).toEqual(['原有'])
    expect(controller.proposals.store.state.items).toHaveLength(2)
    expect(agent.exec(widgetId, { type: 'indicatorTemplate', op: 'apply', name: '原有' })).toMatchObject({
      ok: true,
      status: 'trial',
    })
  })

  it('还原：回到试穿前，存档里什么都不留', async () => {
    const { connect, controller, widgetId, storage } = await setup()
    const agent = connect('a', { panels: 'ask' })
    const added = agent.addPanel('chart') as { widgetId: string }
    expect(controller.store.state.trial?.marked).toEqual([added.widgetId])
    expect(findWidget(controller.store.state.workspace, added.widgetId)).not.toBeNull()
    controller.revertTrial()
    expect(controller.store.state.trial).toBeNull()
    expect(findWidget(controller.store.state.workspace, added.widgetId)).toBeNull()
    expect(findWidget(reloaded(storage).store.state.workspace, added.widgetId)).toBeNull()
    expect(findWidget(controller.store.state.workspace, widgetId)).not.toBeNull()
  })

  it('试穿中切走工作区：还原，存档没变；人在别处的改动照常存', async () => {
    const { connect, controller, widgetId, workspaceId, storage } = await setup()
    const before = storage.getItem(WORKSPACE_STORAGE_KEY)
    const agent = connect('a', { panels: 'ask' })
    agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    agent.addPanel('chart')
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(before)
    controller.createWorkspace('elsewhere')
    expect(controller.store.state.trial).toBeNull()
    controller.activateWorkspace(workspaceId)
    expect(hiddenTools(controller, widgetId)).toEqual([])
    expect(controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)).toHaveLength(1)
    const archived = reloaded(storage).store.state.workspace
    expect(archived.workspaces.map((workspace) => workspace.id)).toContain('elsewhere')
    expect(hiddenTools(reloaded(storage), widgetId)).toEqual([])
  })

  it('存档读不出来时，接受也不覆盖原来那份（留给人在设置里重置）', async () => {
    const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, '{broken']])
    const storage: StoragePort = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
    }
    const controller = createConsoleController(storage)
    expect(controller.store.state.archiveStatus).toBe('invalid')
    const api = createAgentApi(controller)
    const agent = api.connect({ kind: 'script', name: 'a' })
    controller.setAgentGrant('script:a', { levels: { panels: 'ask' } })
    expect(agent.addPanel('chart')).toMatchObject({ status: 'trial' })
    expect(controller.acceptTrial()).toMatchObject({ ok: true })
    expect(data.get(WORKSPACE_STORAGE_KEY)).toBe('{broken')
    expect(controller.store.state.archiveStatus).toBe('invalid')
  })

  it('一次试穿：同一个 Agent 再改叠进去；别的 Agent 这时改，进待确认', async () => {
    const { connect, controller, widgetId } = await setup()
    const a = connect('a', { panels: 'ask' })
    const b = connect('b', { panels: 'ask' })
    a.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    a.exec(widgetId, { type: 'rename', title: '主图' })
    expect(controller.store.state.trial).toMatchObject({ changes: 2, marked: [widgetId] })
    expect(kindOf(b.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: false }))).toBe('queued')
  })

  it('没改成（没有这种面板）不开始试穿；收回权限就还原', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('a', { panels: 'ask' })
    expect(agent.addPanel('nope')).toMatchObject({ ok: false })
    expect(controller.store.state.trial).toBeNull()
    agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    controller.setAgentGrant('script:a', { levels: { panels: 'deny' } })
    expect(controller.store.state.trial).toBeNull()
    expect(hiddenTools(controller, widgetId)).toEqual([])
  })
})

describe('读过外部内容（#713）', () => {
  // 「功能不在就会失败」：把 gate.ts 里「读过 external 就压到先问」去掉，下面头一条与第三条立刻红（直接执行了）。
  const WIDE: Partial<Levels> = { panels: 'allow', watch: 'allow' }

  it('读过新闻：改面板设成「允许」也先试穿，试穿条带原因；自选也进待确认，卡片带原因', async () => {
    const { controller, connect } = await setup()
    const agent = connect('a', WIDE)
    expect(await agent.datasets.read('news.items')).toMatchObject({ ok: false })
    const tried = agent.addPanel('chart')
    expect(tried).toMatchObject({ ok: true, status: 'trial' })
    expect((tried as { message: string }).message).toContain('读过外部内容')
    expect(controller.store.state.trial).toMatchObject({ agent: 'script:a', external: ['news.items'] })
    const queued = agent.watchlist({ type: 'create', name: '主力' })
    expect(queued).toMatchObject({ ok: true, status: 'pending' })
    expect(controller.store.state.prefs.watchlists.map((list) => list.name)).not.toContain('主力')
    expect(agent.pending()).toMatchObject([{ kind: 'action', resource: 'watch', external: ['news.items'] }])
  })

  it('只读平台数据：照原来的权限，直接做', async () => {
    const { controller, connect } = await setup()
    const agent = connect('a', WIDE)
    agent.describe()
    agent.datasets.list()
    expect(await agent.datasets.read('sim.movers')).toMatchObject({ ok: false })
    agent.watchlists()
    expect(kindOf(agent.addPanel('chart'))).toBe('ran')
    expect(controller.store.state.trial).toBeNull()
    expect(kindOf(agent.watchlist({ type: 'create', name: '主力' }))).toBe('ran')
    expect(agent.pending()).toEqual([])
  })

  it('重连、同名换一个 session 都清不掉标记；别的 Agent 不受影响', async () => {
    const { api, controller, connect } = await setup()
    const who = { kind: 'openalice', name: 'ws-1' } as const
    const first = api.connect({ ...who, session: 's1' })
    controller.setAgentGrant(agentKey(who), { levels: WIDE })
    void first.datasets.read('news.items')
    // 重连（照文档跑脚本的 Agent 常这样）。
    expect(kindOf(api.connect({ ...who, session: 's1' }).addPanel('chart'))).toBe('trial')
    controller.revertTrial()
    // 注入的文字让 Agent 换个 session 重连：授权档按 kind:name 还在，标记也还在。
    const next = api.connect({ ...who, session: 's2' })
    expect(kindOf(next.watchlist({ type: 'create', name: '主力' }))).toBe('queued')
    expect(kindOf(api.connect(who).addPanel('chart'))).toBe('trial')
    controller.revertTrial()
    // 连很多个 session 也挤不掉（不淘汰）。
    for (let index = 0; index < 250; index += 1) api.connect({ ...who, session: `x${index}` })
    expect(kindOf(api.connect({ ...who, session: 's1' }).watchlist({ type: 'create', name: '三' }))).toBe('queued')
    // 没读过外部内容的另一个 Agent 照原来的权限。
    expect(kindOf(connect('other', WIDE).watchlist({ type: 'create', name: '次要' }))).toBe('ran')
  })

  it('拒绝照旧是拒绝；读被拒（没读到）不算读过', async () => {
    const { connect } = await setup()
    const denied = connect('a', { panels: 'deny', watch: 'allow' })
    void denied.datasets.read('news.items')
    expect(kindOf(denied.addPanel('chart'))).toBe('denied')
    const blind = connect('b', { state: 'deny', watch: 'allow' })
    expect(() => blind.datasets.read('news.items')).toThrow(AgentDenied)
    expect(kindOf(blind.watchlist({ type: 'create', name: '主力' }))).toBe('ran')
  })
})

describe('读回的图层脚本和分析工具定义（#2304、#1272）', () => {
  const WIDE: Partial<Levels> = { panels: 'allow', watch: 'allow' }
  const DEFINITION = JSON.stringify({ version: 1, title: '别人给的工具', data: [], view: { type: 'table' } })
  /** 工作台上放一个分析组件，写好定义：by 是 Agent 时带未核对的标记（#712），是 null 时是人写的。 */
  type Agent = ReturnType<ReturnType<typeof createAgentApi>['connect']>
  const analysisBy = (controller: ConsoleController, maker: Agent | null) => {
    const workspace = controller.activeWorkspace()
    if (maker) {
      const { widgetId } = maker.addPanel('analysis') as { ok: true; widgetId: string }
      expect(maker.exec(widgetId, { type: 'set', key: 'definition', value: DEFINITION })).toMatchObject({ ok: true })
      return widgetId
    }
    const widgetId = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'analysis')!
    expect(controller.panelAction(widgetId, { type: 'set', key: 'definition', value: DEFINITION })).toMatchObject({
      ok: true,
    })
    return widgetId
  }

  it('有一个带未核对 Agent 标记的分析组件：describe() 以后设成「允许」的改面板变成试穿，原因是「读过外部内容：分析工具定义」', async () => {
    const { controller, connect } = await setup()
    analysisBy(controller, connect('maker', WIDE))
    const agent = connect('a', WIDE)
    agent.describe()
    const tried = agent.addPanel('chart')
    expect(tried).toMatchObject({ ok: true, status: 'trial' })
    expect(controller.store.state.trial).toMatchObject({ agent: 'script:a', external: [ANALYSIS_DEFINITIONS] })
    expect(trialReason(controller)).toContain('读过外部内容：分析工具定义')
  })

  it('同一次 describe 读到分析工具定义和多个未核对的脚本，每类原因只列一次', async () => {
    const { controller, connect, widgetId } = await setup()
    const maker = connect('maker', WIDE)
    analysisBy(controller, maker)
    expect(maker.exec(widgetId, scriptLayer)).toMatchObject({ ok: true })
    expect(maker.exec(widgetId, scriptLayer)).toMatchObject({ ok: true })
    const agent = connect('a', WIDE)
    agent.describe()
    expect(agent.addPanel('chart')).toMatchObject({ status: 'trial' })
    expect(trialReason(controller)).toContain('读过外部内容：分析工具定义、指标脚本')
  })

  it('人写的脚本、核对过的脚本和没有脚本文本的 Agent 图层都照原权限', async () => {
    const { controller, connect, widgetId } = await setup()
    const maker = connect('maker', WIDE)
    expect(controller.panelAction(widgetId, scriptLayer)).toMatchObject({ ok: true })
    const checked = maker.exec(widgetId, scriptLayer) as { id: string }
    expect(controller.verifyAgentWork(widgetId, checked.id)).toEqual({ ok: true })
    expect(maker.exec(widgetId, { type: 'addLayer', ref: 'rsi' })).toMatchObject({ ok: true })
    expect(maker.exec(widgetId, { ...scriptLayer, script: '' })).toMatchObject({ ok: true })
    const agent = connect('a', WIDE)
    agent.describe()
    agent.widget(widgetId)
    expect(agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })).toEqual({ ok: true })
    expect(controller.store.state.trial).toBeNull()
  })

  it('widget(id) 读回那一个带未核对标记的分析组件：同样算读过外部内容', async () => {
    const { controller, connect } = await setup()
    const id = analysisBy(controller, connect('maker', WIDE))
    const agent = connect('a', WIDE)
    agent.widget(id)
    expect(kindOf(agent.addPanel('chart'))).toBe('trial')
  })

  it('全是人写的定义、或 Agent 写的已经人核对过：照原来的权限直接做', async () => {
    const { controller, connect } = await setup()
    analysisBy(controller, null)
    const agent = connect('a', WIDE)
    agent.describe()
    expect(kindOf(agent.addPanel('chart'))).toBe('ran')
    expect(controller.store.state.trial).toBeNull()
    const checked = analysisBy(controller, connect('maker', WIDE))
    controller.verifyAgentWork(checked)
    const other = connect('b', WIDE)
    other.describe()
    other.widget(checked)
    expect(kindOf(other.addPanel('chart'))).toBe('ran')
  })
})

describe('一次交出整个工作区（#659）', () => {
  const desk = {
    name: '复盘台',
    layout: {
      split: 'row',
      children: [
        { panels: [{ kind: 'watchlist', group: 'A' }] },
        {
          split: 'column',
          children: [{ panels: [{ kind: 'chart', group: 'A' }] }, { panels: [{ kind: 'dom', group: 'A' }] }],
        },
      ],
    },
  }

  it('先问：三格一起试穿、都带标记；接受后存档里是这三格，联动组里换品种三格都跟着', async () => {
    const { connect, controller, storage } = await setup()
    const agent = connect('a', { panels: 'ask' })
    const tried = agent.setWorkspace(desk) as { status: string; ids: string[] }
    expect(tried.status).toBe('trial')
    expect(controller.store.state.trial?.marked).toEqual(tried.ids)
    expect(controller.activeWorkspace().name).toBe('复盘台')
    controller.acceptTrial()
    const saved = createConsoleController(storage).activeWorkspace()
    expect(saved.name).toBe('复盘台')
    expect(saved.layout.panes.map((pane) => pane.widgets.map((widget) => [widget.kind, widget.group]))).toEqual([
      [['watchlist', 'A']],
      [['chart', 'A']],
      [['dom', 'A']],
    ])
    const chart = tried.ids[1]
    controller.panelAction(chart, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
    expect(controller.activeWorkspace().layout.panes.map((pane) => pane.widgets[0].symbol)).toEqual([
      'BTCUSDT.BINANCE',
      'BTCUSDT.BINANCE',
      'BTCUSDT.BINANCE',
    ])
  })

  it('Agent 改的名也算这边改过：之后别处改名，接受仍用 Agent 起的名', async () => {
    const { connect, controller, storage } = await setup()
    const agent = connect('a', { panels: 'ask' })
    agent.setWorkspace(desk)
    const id = controller.activeWorkspace().id
    const saved = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    saved.workspaces.find((w: { id: string }) => w.id === id).name = '别处的名'
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(saved))
    controller.acceptTrial()
    expect(createConsoleController(storage).activeWorkspace().name).toBe('复盘台')
  })

  it('规格不对：什么都不改、不进待确认，列出每一处原因', async () => {
    const { connect, controller } = await setup()
    const agent = connect('a', { panels: 'ask' })
    const before = controller.store.state.workspace
    const result = agent.setWorkspace({ layout: { panels: [{ kind: 'nope' }] } })
    expect(result).toMatchObject({
      ok: false,
      problems: ['layout.panels[0].kind 没有这种面板：nope（可用的见 catalog()）'],
    })
    expect(controller.store.state.workspace).toBe(before)
    expect(controller.store.state.trial).toBeNull()
    expect(controller.proposals.store.state.items).toEqual([])
  })
})

describe('范围', () => {
  async function twoWorkspaces() {
    const env = await setup()
    env.controller.createWorkspace('ws-b')
    const other = env.controller.addWidget(
      'ws-b',
      env.controller.store.state.workspace.workspaces[1].layout.focusedPaneId,
      'chart',
    )!
    return { ...env, other }
  }

  it('describe 和 widget 只给范围内的工作区；范围外的整个不出现', async () => {
    const { connect, workspaceId, widgetId, other } = await twoWorkspaces()
    const agent = connect('a', {}, [workspaceId])
    expect(agent.describe().workspaces.map((w) => w.id)).toEqual([workspaceId])
    expect(agent.widget(widgetId)).not.toBeNull()
    expect(agent.widget(other)).toBeNull()
    const full = connect('b')
    expect(full.describe().workspaces).toHaveLength(2)
  })

  it('只读另一张图或读不到范围外的脚本，不收紧改面板权限（#2304）', async () => {
    const { connect, workspaceId, widgetId, other } = await twoWorkspaces()
    const maker = connect('maker', { panels: 'allow' })
    expect(maker.exec(other, scriptLayer)).toMatchObject({ ok: true })
    const scoped = connect('a', { panels: 'allow' }, [workspaceId])
    scoped.describe()
    expect(scoped.widget(other)).toBeNull()
    expect(scoped.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })).toEqual({ ok: true })
    const full = connect('b', { panels: 'allow' })
    expect(full.widget(widgetId)).not.toBeNull()
    expect(full.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: false })).toEqual({ ok: true })
  })

  it('范围外的面板改不了、范围外加不了面板，不悄悄改去别处', async () => {
    const { connect, workspaceId, widgetId, other, controller } = await twoWorkspaces()
    const agent = connect('a', { panels: 'allow' }, [workspaceId])
    expect(agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })).toMatchObject({ ok: true })
    expect(agent.exec(other, { type: 'tool', id: 'screenshot', hidden: true })).toMatchObject({
      ok: false,
      code: 'denied',
    })
    expect(agent.addPanel('chart', { workspaceId: 'ws-b' })).toMatchObject({ ok: false, code: 'denied' })
    controller.activateWorkspace('ws-b')
    // 不写工作区就是当前工作区；当前不在范围里就拒绝
    expect(agent.addPanel('chart')).toMatchObject({ ok: false, code: 'denied' })
  })

  it('跨工作区的操作（模板簿）：只授权了指定工作区的 Agent 拒绝，全部工作区照档位', async () => {
    const { connect, workspaceId, widgetId } = await twoWorkspaces()
    const scoped = connect('a', { panels: 'allow' }, [workspaceId])
    expect(scoped.exec(widgetId, { type: 'template', op: 'add', name: 'T' })).toMatchObject({
      ok: false,
      code: 'denied',
    })
    // 只动这一个面板的模板操作不算跨工作区
    expect(scoped.exec(widgetId, { type: 'template', op: 'reset' }).ok).toBe(true)
    const all = connect('b', { panels: 'allow' })
    expect(all.exec(widgetId, { type: 'template', op: 'add', name: 'T' })).toMatchObject({ ok: true })
  })

  it('范围只管有工作区的资源：自选提醒不受限制', async () => {
    const { connect, workspaceId } = await twoWorkspaces()
    const agent = connect('a', { watch: 'allow', state: 'allow' }, [workspaceId])
    expect(agent.watchlist({ type: 'create', name: 'x' })).toMatchObject({ ok: true })
    expect(agent.watchlists()).toHaveLength(2)
  })

  it('新建的工作区不在指定范围里', async () => {
    const { connect, workspaceId, controller } = await twoWorkspaces()
    const agent = connect('a', {}, [workspaceId])
    controller.createWorkspace('ws-c')
    expect(agent.describe().workspaces.map((w) => w.id)).not.toContain('ws-c')
  })
})

describe('改了从下一次调用起生效', () => {
  it('收回、放开、删掉登记，下一次调用就按新的来，同一个句柄', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('a', { panels: 'allow' })
    const act = () => agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: false })
    expect(kindOf(act())).toBe('ran')
    controller.setAgentGrant('script:a', { levels: { panels: 'deny' } })
    expect(kindOf(act())).toBe('denied')
    controller.setAgentGrant('script:a', { levels: { panels: 'ask' } })
    expect(kindOf(act())).toBe('trial')
    controller.removeAgent('script:a')
    expect(kindOf(act())).toBe('denied') // 没登记，按默认档
    expect(agent.describe().workspaces).toHaveLength(1) // 默认档仍能读界面
  })

  it('设置在存储里：手改成订单「允许」也放不出去', async () => {
    const { connect, controller } = await setup()
    const agent = connect('a')
    const prefs = controller.store.state.prefs.agentPermissions
    controller.setAgentGrant('script:a', { levels: { orders: 'allow' as Level } })
    expect(controller.agentGrant('script:a')!.levels.orders).toBe('ask')
    expect(prefs).toBeDefined()
    expect(
      kindOf(await agent.execution.submit({ account: 'x', instrument: 'y', side: 'buy', type: 'market', qty: '1' })),
    ).toBe('ran')
  })
})

describe('i18n.lookup（检查模式，#1469）', () => {
  it('默认档（只读界面状态）就能查：传 id、传源文都回 { id, source, translation, origin }，找不到是 null；被收回读权限就拒', async () => {
    const { connect } = await setup()
    const id = await messageId('不延长')
    await activateLocale('en')
    try {
      const agent = connect('a')
      const expected = { id, source: '不延长', translation: "Don't extend", origin: 'builtin' }
      expect(await agent.i18n.lookup(id)).toEqual(expected)
      expect(await agent.i18n.lookup('不延长')).toEqual(expected)
      expect(await agent.i18n.lookup('这句话谁也没有')).toBeNull()
      expect(() => connect('b', { state: 'deny' }).i18n.lookup(id)).toThrow(AgentDenied)
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

describe('replyLanguage（Agent 回复语言，#1506）', () => {
  it('默认档就能读：跟随界面时是当前界面语言，固定了就是固定的；被收回读权限就拒', async () => {
    const { connect, controller } = await setup()
    const agent = connect('a')
    expect(agent.replyLanguage()).toEqual({ setting: 'follow', language: 'zh-CN' })
    await activateLocale('en')
    try {
      expect(agent.replyLanguage()).toEqual({ setting: 'follow', language: 'en' })
      controller.setAgentReplyLanguage('zh-CN')
      expect(agent.replyLanguage()).toEqual({ setting: 'zh-CN', language: 'zh-CN' })
      expect(() => connect('b', { state: 'deny' }).replyLanguage()).toThrow(AgentDenied)
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

describe('日志与 history', () => {
  it('被拒记一条警告，进了待确认记一条信息，都带 Agent 的名字', async () => {
    const { connect, widgetId } = await setup()
    const agent = connect('robot')
    log.clear()
    agent.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    expect(log.entries().map((entry) => [entry.level, entry.source, entry.message])).toEqual([
      ['warn', 'agent', expect.stringContaining('Agent robot 被拒 exec：')],
    ])
  })

  it('history 只读自己的记录：别的 Agent 的、建好之前的都不在', async () => {
    const { connect, widgetId } = await setup()
    const a = connect('a', { panels: 'allow' })
    a.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: true })
    const b = connect('b', { panels: 'allow' })
    expect(b.history()).toEqual([])
    b.exec(widgetId, { type: 'tool', id: 'screenshot', hidden: false })
    expect(b.history()).toHaveLength(1)
    expect(a.history()).toHaveLength(1)
    expect(a.history().every((entry) => entry.agent === 'script:a')).toBe(true)
  })

  it('permissions() 告诉 Agent 自己有哪些权限', async () => {
    const { connect } = await setup()
    const agent = connect('a', { panels: 'ask' }, ['x'])
    expect(agent.permissions()).toMatchObject({ levels: { panels: 'ask', state: 'allow' }, scope: ['x'] })
  })
})

describe('Agent 碰不到权限设置', () => {
  it('句柄上没有改权限、接受 / 拒绝待确认、开关交易锁、台账导入重置的入口', async () => {
    const { connect } = await setup()
    const names = JSON.stringify(flatten(OPS).map(([name]) => name))
    for (const forbidden of ['Grant', 'accept', 'reject', 'Lock', 'lock', 'import', 'reset', 'playbook', 'remove'])
      expect(names).not.toContain(forbidden)
    const agent = connect('a')
    expect(Object.keys(agent).filter((key) => /grant|accept|reject|permission/i.test(key))).toEqual(['permissions'])
  })
})

describe('无人值守的运行（#1915 第五刀）', () => {
  // 「功能不在就会失败」：去掉 gate.ts 里 options.unattended 的压档，下面第一条立刻红（直接执行了）。
  it('「允许」压成先问：写操作进待确认，人不接受就不生效；读不受影响', async () => {
    const { api, controller } = await setup()
    const identity = { kind: 'script', name: 'u' } as const
    const agent = api.connect(identity, { unattended: true })
    controller.setAgentGrant(agentKey(identity), { levels: { watch: 'allow' }, scope: 'all' })
    expect(agent.watchlists()).toBeTruthy()
    const queued = agent.watchlist({ type: 'create', name: '主力' })
    expect(queued).toMatchObject({ ok: true, status: 'pending' })
    expect((queued as { message: string }).message).toContain('无人值守')
    expect(controller.store.state.prefs.watchlists.map((list) => list.name)).not.toContain('主力')
    expect(agent.pending()).toMatchObject([{ kind: 'action', resource: 'watch' }])
  })

  it('不放宽：没开权限的仍然拒绝；有人值守的连接照原来', async () => {
    const { api, controller } = await setup()
    const identity = { kind: 'script', name: 'u' } as const
    const plain = api.connect(identity)
    const unattended = api.connect(identity, { unattended: true })
    controller.setAgentGrant(agentKey(identity), { levels: { watch: 'allow' }, scope: 'all' })
    expect(kindOf(plain.watchlist({ type: 'create', name: '主力' }))).toBe('ran')
    controller.setAgentGrant(agentKey(identity), { levels: { watch: 'deny' }, scope: 'all' })
    expect(kindOf(unattended.watchlist({ type: 'create', name: '乙' }))).toBe('denied')
  })
})

// 布局（#2295，KatanaUI#107 差距表第 6 项）：关闭、最大化、套预设、切工作区，跟人在界面上做的是同一个动作。
describe('布局：关闭、最大化、套预设、切工作区', () => {
  const layoutOf = (controller: ConsoleController) => controller.activeWorkspace().layout

  it('允许时直接做：最大化一格再还原、套 2×2、关掉一个面板', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('a', { panels: 'allow' })
    expect(agent.maximizePane('p2')).toEqual({ ok: true })
    expect(layoutOf(controller).maximizedPaneId).toBe('p2')
    expect(agent.describe().workspaces[0].maximizedPaneId).toBe('p2')
    expect(agent.maximizePane(null)).toEqual({ ok: true })
    expect(layoutOf(controller).maximizedPaneId).toBeNull()
    expect(agent.maximizePane('nope')).toMatchObject({ ok: false })

    expect(agent.arrangeCharts('4-grid')).toEqual({ ok: true })
    const charts = layoutOf(controller)
      .panes.flatMap((pane) => pane.widgets)
      .filter((widget) => widget.kind === 'chart')
    expect(charts).toHaveLength(4)
    expect(charts[0].id).toBe(widgetId)
    expect(agent.arrangeCharts('17-grid')).toMatchObject({ ok: false, message: expect.stringContaining('4-grid') })

    expect(agent.closePanel(widgetId)).toEqual({ ok: true })
    expect(findWidget(controller.store.state.workspace, widgetId)).toBeNull()
    expect(layoutOf(controller).panes).toHaveLength(3)
  })

  it('恢复默认布局：只换指定工作区的格子；空白新建的工作区不知道默认，原样退回', async () => {
    const { connect, controller, workspaceId } = await setup()
    const agent = connect('a', { panels: 'allow' })
    const panes = (id: string) => controller.store.state.workspace.workspaces.find((w) => w.id === id)!.layout.panes
    expect(agent.restoreLayout()).toMatchObject({ ok: false, message: expect.stringContaining('不知道它的默认布局') })

    const made = controller.createWorkspaceFromTemplate('ws-tpl', 'cn-compare')!
    const built = panes(made).length
    const kept = panes(workspaceId).length
    controller.closePane(made, panes(made)[0].id)
    expect(panes(made)).toHaveLength(built - 1)
    controller.activateWorkspace(workspaceId)

    expect(agent.restoreLayout({ workspaceId: made })).toEqual({ ok: true })
    expect(panes(made)).toHaveLength(built)
    expect(panes(workspaceId)).toHaveLength(kept)
  })

  it('先问时恢复默认布局：能恢复的进试穿，不能恢复的不进待确认', async () => {
    const { connect, controller, workspaceId } = await setup()
    const asked = connect('a', { panels: 'ask' })
    expect(asked.restoreLayout()).toMatchObject({ ok: false })
    expect(asked.pending()).toEqual([])
    controller.createWorkspaceFromTemplate('ws-tpl', 'cn-compare')
    expect(kindOf(asked.restoreLayout())).toBe('trial')
    expect(controller.store.state.workspace.activeWorkspaceId).not.toBe(workspaceId)
  })

  it('先问时切工作区进待确认，人接受了才交给界面去切', async () => {
    const { connect, controller, workspaceId } = await setup()
    const other = controller.createWorkspace('ws-other')!
    controller.activateWorkspace(workspaceId)
    const seen: string[] = []
    // 界面照路由那样切过去：拿锁、设为当前。
    controller.onWorkspaceRequest(async (id) => {
      seen.push(id)
      await controller.claimWorkspace(id)
    })
    const agent = connect('a', { panels: 'ask' })
    const queued = agent.switchWorkspace(other) as { status: string; id: string }
    expect(queued.status).toBe('pending')
    expect(seen).toEqual([])
    expect(await controller.proposals.accept(queued.id)).toMatchObject({ ok: true })
    expect(seen).toEqual([other])
    expect(controller.proposals.store.state.items.find((item) => item.id === queued.id)?.state).toBe('accepted')
  })

  // PR #2298 审查：拿锁失败（别的窗口刚把它打开）原来仍回 ok:true。
  it('切工作区拿不到锁就不切、回失败；先问时人接受了也记成没执行', async () => {
    // 浏览器回答「锁被别人拿着」，但本窗口还没刷新过「别处占着」（query 是空的）。
    const deny = createWindowLocks({
      manager: {
        request: (_name: string, _options: unknown, callback: (lock: null) => unknown) =>
          Promise.resolve(callback(null)),
        query: () => Promise.resolve({ held: [], pending: [] }),
      } as unknown as LockManager,
      channel: null,
    })
    const { connect, controller, workspaceId } = await setup({ locks: deny })
    const other = controller.createWorkspace('ws-other')!
    controller.activateWorkspace(workspaceId)
    const seen: string[] = []
    controller.onWorkspaceRequest((id) => seen.push(id))
    const allowed = connect('a', { panels: 'allow' })
    expect(await allowed.switchWorkspace(other)).toEqual({
      ok: false,
      message: expect.stringContaining('另一个窗口'),
    })
    const asked = connect('b', { panels: 'ask' })
    const queued = asked.switchWorkspace(other) as { status: string; id: string }
    expect(queued.status).toBe('pending')
    expect(await controller.proposals.accept(queued.id)).toMatchObject({ ok: false })
    expect(controller.proposals.store.state.items.find((item) => item.id === queued.id)?.state).toBe('rejected')
    expect(seen).toEqual([])
  })

  // PR #2298 审查：人接受以后执行出错（拿锁时抛了），Agent 日志里也要有这一条「接受了、没执行成」。
  it('先问时人接受了、切工作区出错：记成没执行，Agent 日志里有这次接受和它的结果', async () => {
    let broken = ''
    const base = createWindowLocks({ manager: null, channel: null })
    const locks: WindowLocks = {
      ...base,
      claim: (id) => (id === broken ? Promise.reject(new Error('锁坏了')) : base.claim(id)),
    }
    const { connect, controller, workspaceId } = await setup({ locks })
    broken = controller.createWorkspace('ws-other')!
    controller.activateWorkspace(workspaceId)
    controller.onWorkspaceRequest(() => {})
    const agent = connect('a', { panels: 'ask' })
    const queued = agent.switchWorkspace(broken) as { status: string; id: string }
    expect(queued.status).toBe('pending')
    expect(await controller.proposals.accept(queued.id)).toEqual({ ok: false, message: '锁坏了' })
    expect(controller.proposals.store.state.items.find((item) => item.id === queued.id)?.state).toBe('rejected')
    expect(agent.history().at(-1)).toMatchObject({ approved: true, result: { ok: false, message: '锁坏了' } })
  })

  // 允许时直接执行、执行出错（拿锁时抛了）：跟先问那条一样，回一个没执行成的结果，Agent 日志里有这一条。
  it('允许时切工作区出错：回没执行成，Agent 日志里有这次的结果', async () => {
    let broken = ''
    const base = createWindowLocks({ manager: null, channel: null })
    const locks: WindowLocks = {
      ...base,
      claim: (id) => (id === broken ? Promise.reject(new Error('锁坏了')) : base.claim(id)),
    }
    const { connect, controller, workspaceId } = await setup({ locks })
    broken = controller.createWorkspace('ws-other')!
    controller.activateWorkspace(workspaceId)
    controller.onWorkspaceRequest(() => {})
    const agent = connect('a', { panels: 'allow' })
    expect(await agent.switchWorkspace(broken)).toEqual({ ok: false, message: '锁坏了' })
    expect(agent.history().at(-1)).toMatchObject({ result: { ok: false, message: '锁坏了' } })
  })

  // PR #2298 审查：执行时同步抛错，也要回没执行成、Agent 日志里有这一条，不把异常漏给 Agent。
  it('允许时执行同步抛错：回没执行成，Agent 日志里有这次的结果', async () => {
    const { connect, controller, workspaceId } = await setup()
    const other = controller.createWorkspace('ws-other')!
    controller.activateWorkspace(workspaceId)
    controller.requestWorkspace = () => {
      throw new Error('坏了')
    }
    const agent = connect('a', { panels: 'allow' })
    expect(agent.switchWorkspace(other)).toEqual({ ok: false, message: '坏了' })
    expect(agent.history().at(-1)).toMatchObject({ result: { ok: false, message: '坏了' } })
  })

  it('先问时关面板、最大化在工作台上试穿，还原就回到原样', async () => {
    const { connect, controller, widgetId } = await setup()
    const agent = connect('a', { panels: 'ask' })
    expect(agent.maximizePane('p2')).toMatchObject({ status: 'trial' })
    expect(layoutOf(controller).maximizedPaneId).toBe('p2')
    expect(agent.closePanel(widgetId)).toMatchObject({ status: 'trial' })
    expect(findWidget(controller.store.state.workspace, widgetId)).toBeNull()
    controller.revertTrial()
    expect(findWidget(controller.store.state.workspace, widgetId)).not.toBeNull()
    expect(layoutOf(controller).maximizedPaneId).toBeNull()
  })
})
