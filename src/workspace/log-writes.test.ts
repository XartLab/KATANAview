// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../i18n/text'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import { loadDirectory } from '../connections/sources/data-sources'
import { createAliceClient } from '../connections/agent/alice'
import { createAlertMirror } from '../connections/service/alerts-mirror'
import { monitorClient } from '../connections/service/monitor'
import { createFakeAlertService } from '../connections/service/test-alert-service'
import { serviceSources } from '../connections/sources/service-sources'
import { simInfo } from '../connections/service/test-service'
import { log } from '../logging/log'
import { PanelBoundary } from './pane/PanelBoundary'
import type { StoragePort } from './model'
import { createConsoleController } from './store'
import { withServiceConnections } from './monitors/test-connections'
import { followAlertLog } from './monitors/alert-log'

// 日志要记的每一类事（#235）：触发这件事，日志里多一行，来源、级别对。

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}
const lines = () => log.entries().map((entry) => [entry.level, entry.source, entry.message])

beforeEach(() => {
  log.clear()
  for (const source of ['connections.data', 'connections.agent', 'alerts', 'workspace', 'agent', 'panel'])
    log.setLevel(source, null)
})
afterEach(() => vi.restoreAllMocks())

describe('日志：数据源与 Agent 连接', () => {
  it('连接、断开数据源各记一条；状态没变不记', () => {
    serviceSources.set([simInfo()])
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    controller.setConnection('service:sim', true)
    controller.setConnection('service:sim', false)
    controller.setConnection('不存在的', true)
    const name = serviceSources.get('service:sim')!.name
    expect(lines()).toEqual([
      ['info', 'connections.data', `连接数据源：${textOf(name)}`],
      ['info', 'connections.data', `断开数据源：${textOf(name)}`],
    ])
  })

  it('连接、断开 Agent 各记一条；只改地址不记', () => {
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setAgent({ connected: 'openalice', url: 'http://localhost:3002', credential: null })
    controller.setAgent({ connected: 'openalice', url: 'http://localhost:3003', credential: null })
    controller.setAgent({ connected: null, url: 'http://localhost:3003', credential: null })
    expect(lines()).toEqual([
      ['info', 'connections.agent', '连接 Agent：OpenAlice（http://localhost:3002）'],
      ['info', 'connections.agent', '断开 Agent：OpenAlice'],
    ])
  })

  it('连不上 OpenAlice 记一条错误', async () => {
    const client = createAliceClient('http://localhost:3002', () => Promise.reject(new Error('Failed to fetch')))
    await client.probe()
    expect(lines()).toEqual([
      ['error', 'connections.agent', '连不上 OpenAlice（http://localhost:3002）：Failed to fetch'],
    ])
  })

  it('品种目录拉取失败记一条错误', async () => {
    serviceSources.set([simInfo()])
    const sim = serviceSources.get('service:sim')!
    vi.spyOn(sim, 'directory').mockRejectedValue(new Error('后端 502'))
    loadDirectory(['service:sim'], true)
    await vi.waitFor(() => expect(log.entries()).toHaveLength(1))
    expect(lines()).toEqual([['error', 'connections.data', '品种目录拉取失败（service:sim）：后端 502']])
  })
})

describe('日志：提醒', () => {
  it('触发记信息；刷新页面时已有的旧触发不记', async () => {
    const trigger = {
      id: 't-1',
      alert: 'a-1',
      symbol: 'SIM1USDT-PERP.SIM',
      condition: 'above',
      price: 100,
      upper: null,
      window: null,
      at: 1,
      last: 101,
    } as const
    const book = (ids: string[]) => ({
      alerts: [],
      log: ids.map((id) => ({ ...trigger, id })),
    })
    const reads = [book(['t-1']), book(['t-2', 't-1'])]
    const mirror = createAlertMirror(async () => {
      const next = reads.shift()
      return next
        ? {
            kind: 'changed',
            view: { rev: String(reads.length), at: 0, book: next, escalated: [], unjudged: [], faults: {} },
          }
        : { kind: 'same' }
    }, 1000)
    const stop = followAlertLog(mirror)
    log.clear()
    await mirror.refresh()
    expect(lines()).toEqual([])
    await mirror.refresh()
    expect(lines()).toEqual([['info', 'alerts', '提醒触发：SIM1USDT-PERP.SIM 上穿 100（成交价 101）']])
    stop()
  })
})

describe('日志：工作区', () => {
  it('新建、克隆、导入、删除、保存、重置存档各记一条', () => {
    const controller = withServiceConnections(createConsoleController(memory()))
    const first = controller.store.state.workspace.activeWorkspaceId
    controller.createWorkspace('ws-2')
    controller.cloneWorkspaceTab('ws-3', first)
    controller.importWorkspaceTab('ws-4', controller.store.state.workspace.workspaces[0])
    controller.removeWorkspace('ws-2')
    controller.saveArchive()
    controller.resetArchive()
    expect(lines()).toEqual([
      ['info', 'workspace', '新建工作区：工作区 2'],
      ['info', 'workspace', '克隆工作区：工作区 1 副本'],
      ['info', 'workspace', '导入工作区：工作区 1 导入'],
      ['info', 'workspace', '删除工作区：工作区 2'],
      ['info', 'workspace', '存档已保存到本机'],
      ['warn', 'workspace', '存档已重置：原来读不出来的存档被当前工作区覆盖'],
    ])
  })

  it('没成功的不记：删不掉最后一个工作区', () => {
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.removeWorkspace(controller.store.state.workspace.activeWorkspaceId)
    expect(lines()).toEqual([])
  })
})

describe('日志：Agent 动作', () => {
  it('window.katana 的每个动作写进日志，来源 agent；被拒的记警告；history 读回的是原来的结构', async () => {
    const fake = createFakeAlertService()
    vi.spyOn(monitorClient, 'act').mockImplementation(fake.act)
    vi.spyOn(monitorClient, 'alerts').mockImplementation(fake.read)
    const controller = withServiceConnections(createConsoleController(memory()))
    const api = connectTestAgent(controller)
    log.clear()
    const added = api.addPanel('chart') as { ok: true; widgetId: string }
    api.exec(added.widgetId!, { type: 'tool', id: 'screenshot', hidden: true })
    api.exec(added.widgetId!, { type: 'tool', id: 'symbol', hidden: true })
    api.watchlist({ type: 'delete', list: 'nope' })
    await api.alert({ type: 'resume', id: 'nope' })
    expect(lines()).toEqual([
      ['info', 'agent', 'Agent test 新面板 addPanel：成功'],
      ['info', 'agent', `Agent test 面板 ${added.widgetId} tool：成功`],
      ['warn', 'agent', `Agent test 面板 ${added.widgetId} tool：被拒：品种 不能隐藏`],
      ['warn', 'agent', 'Agent test 自选列表 delete：被拒：列表不存在'],
      ['warn', 'agent', 'Agent test 价格提醒 resume：被拒：提醒不存在'],
    ])
    expect(api.history().map((entry) => [entry.action.type, entry.result.ok])).toEqual([
      ['addPanel', true],
      ['tool', true],
      ['tool', false],
      ['delete', false],
      ['resume', false],
    ])
  })

  it('另一个接口之前写的 Agent 记录不进 history', () => {
    const controller = withServiceConnections(createConsoleController(memory()))
    const older = connectTestAgent(controller)
    older.watchlist({ type: 'delete', list: 'nope' })
    const newer = connectTestAgent(controller)
    expect(newer.history()).toEqual([])
    newer.watchlist({ type: 'delete', list: 'nope' })
    expect(newer.history()).toHaveLength(1)
    expect(older.history()).toHaveLength(2)
  })
})

describe('日志：面板出错', () => {
  it('错误边界抓到的错误记一条错误，带堆栈', () => {
    const boundary = new PanelBoundary({ resetKey: 'a', children: null })
    const failure = new Error('面板炸了')
    boundary.componentDidCatch(failure, { componentStack: '\n  at Body' })
    expect(lines()).toEqual([['error', 'panel', '面板出错：面板炸了']])
    expect(log.entries()[0].data).toEqual({ stack: failure.stack, componentStack: '\n  at Body' })
  })
})
