// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelAction } from '../panels/kit/types'
import { MA_CROSS_SCRIPT, TURTLE_SCRIPT } from '../analysis/script/examples'
import { SCRIPT_REF } from '../analysis/script/definition'
import { openMenuPanel } from './open-menu-panel'
import { splitCells, splitLeaves } from './pane/split-tree'
import { newConnection, newPublicConnection, openSourceIds } from '../connections/connect/connection'
import { defaultTarget } from '../connections/connect/quick-connect'
import { watchlistSymbols } from '../panels/kit/symbol/watchlists'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { connectTestAgent } from '../agent/test-agent'
import { currentDirectory, loadDirectory } from '../connections/sources/data-sources'
import { createWindowsEnv } from './windows-test-env'
import { liveSourceFor } from '../connections/sources/sources'
import type { Quote24h } from '@katanaview/market/instruments'
import { createLedger, createMemoryPort } from '@katanaview/ledger'
import type { Drawing } from '@katanaview/chart'
import {
  decodeWorkspaceState,
  defaultLayout,
  emptyWorkspaceState,
  initialWorkspaceState,
  MAX_PANES,
  serializeWorkspaceState,
  setGroupSymbol,
  WORKSPACE_STORAGE_KEY,
  drawingsLimit,
  WORKSPACE_VERSION,
  type StoragePort,
  alignGroupSymbols,
  alignSyncedDrawings,
  mergeSyncedDrawings,
  stampPlacement,
  type WorkspaceState,
} from './model'
import { revealCount } from '../panels/help/help-reveal'
import { draftFor, takeDraft } from '../panels/kit/ask-agent'
import { MAX_CUSTOM_INTERVALS } from '../panels/kit/host'
import { DOCK_WIDTH_MAX, DOCK_WIDTH_MIN } from '../panels/kit/settings/settings-model'
import { alertMirror } from '../connections/service/alerts-mirror'
import { monitorClient } from '../connections/service/monitor'
import { createFakeAlertService } from '../connections/service/test-alert-service'
import { sharedDrawings } from '../panels/kit/drawing/drawing-scope'
import { linkMainOf } from './link-main-panels'
import { createConsoleController, PREFS_STORAGE_KEY, type ConsoleController } from './store'
import { SCRIPT_STORAGE_KEY } from './script-storage'
import { DEFAULT_TEMPLATE, FIRST_SCREEN_TEMPLATE } from './templates/templates'
import { isTradingDesk } from './templates/trading-desk'
import { workspaceName as displayName } from '../panels/kit/workspace-name'
import { withServiceConnections } from './monitors/test-connections'
import { createLinkBridge } from '../panels/kit/link-bridge'
import { activeTool, builtInTool } from '../analysis/tools'
import type { CatalogItem } from '../panels/catalog'
import { catalogSettings } from '../panels/catalog-settings'
import { setReplay, startReplay } from '../connections/sources/replay'
import { peekLook } from '../panels/chart/timeframe/look-request'

// 品种目录经本机服务：服务那头在内存里搭（线上约定的内存传输 + 模拟市场），全局的 serviceSources 换成接着它的一份。
vi.mock('../connections/sources/service-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connections/sources/service-sources')>()
  const { simWire } = await import('../connections/service/test-service')
  const wire = simWire()
  const sources = actual.createServiceSources({ link: wire.link })
  sources.set([wire.info])
  return { ...actual, serviceSources: sources }
})

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

// 这里的用例都从两个空格子起步（addWidget 往 p1 / p2 里加）：先存一份空工作区；首屏的默认工作区另有用例（下面「首屏默认工作区」）。
beforeAll(() => activateLocale('zh-CN'))

const limitAll = drawingsLimit.bytes
afterEach(() => void (drawingsLimit.bytes = limitAll))

const setup = () => {
  const storage = memory()
  storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
  const controller = withServiceConnections(createConsoleController(storage))
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  return { storage, controller, workspaceId }
}

describe('联动主面板按放进来的先后，不按格子次序（#2357 决定 1，#2365 审查）', () => {
  it('先在右格放市场深度、再在左格放订单簿：主面板是市场深度，重开后不变', () => {
    const { storage, controller, workspaceId } = setup()
    const first = controller.addWidget(workspaceId, 'p2', 'dom')!
    controller.panelAction(first, { type: 'group', group: 'A' })
    const second = controller.addWidget(workspaceId, 'p1', 'orderBook')!
    controller.panelAction(second, { type: 'group', group: 'A' })
    const main = (from: typeof controller) =>
      linkMainOf(from.activeWorkspace().layout.panes, { solo: null, hidden: [], floating: [] }).get('A')
    expect(main(controller)).toBe(first)
    const reopened = withServiceConnections(createConsoleController(storage))
    expect(reopened.store.state.archiveStatus).toBe('saved')
    expect(main(reopened)).toBe(first)
  })

  it('带着原面板序号的克隆重新记号；撤销关闭带回来的、没人占的号照旧', () => {
    const { controller } = setup()
    const widget = (id: string, placed: number) => ({ ...controller.activeWorkspace().layout.panes[0], id, placed })
    const state = (...widgets: unknown[]) =>
      ({ workspaces: [{ id: 'w', layout: { panes: [{ id: 'p1', widgets }] } }] }) as unknown as WorkspaceState
    const numbers = (result: WorkspaceState) => result.workspaces[0].layout.panes[0].widgets.map((w) => w.placed)
    const [a, b] = [widget('a', 1), widget('b', 2)]
    expect(numbers(stampPlacement(state(a, b), state(a, b, widget('copy', 1))))).toEqual([1, 2, 3])
    expect(numbers(stampPlacement(state(b), state(a, b)))).toEqual([1, 2])
  })
})

// #2357 决定 1 只让组里一个面板画品种框，前提是同组面板看的是同一个品种。带着旧品种回到组里的面板跟组走（#2365 审查）。
describe('面板带着旧品种回到联动组：跟组眼下的品种走', () => {
  const [one, two] = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM']
  function linked() {
    const env = setup()
    const chart = env.controller.addWidget(env.workspaceId, 'p1', 'chart')!
    const dom = env.controller.addWidget(env.workspaceId, 'p2', 'dom')!
    for (const id of [chart, dom]) env.controller.panelAction(id, { type: 'group', group: 'A' })
    env.controller.panelAction(chart, { type: 'symbol', symbol: one })
    return { ...env, chart, dom }
  }
  const symbols = (controller: ReturnType<typeof setup>['controller']) =>
    controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.symbol))

  it('撤销关闭：关掉市场深度、图表换品种、再撤销', () => {
    const { controller, workspaceId, chart } = linked()
    controller.closeWidgetTab(workspaceId, 'p2', 0)
    controller.panelAction(chart, { type: 'symbol', symbol: two })
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(symbols(controller)).toEqual([two, two])
    expect(controller.redoLayout(workspaceId).ok).toBe(true)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(symbols(controller)).toEqual([two, two])
  })

  it('存档里同组品种不一致（旧版本撤销留下的）：读进来按图表统一', () => {
    const { storage, controller } = linked()
    const state = structuredClone(controller.store.state.workspace)
    const panes = state.workspaces[0].layout.panes
    panes[1].widgets[0] = { ...panes[1].widgets[0], symbol: two }
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(state))
    expect(symbols(withServiceConnections(createConsoleController(storage)))).toEqual([one, one])
  })

  it('从别的工作区挪进来的面板', () => {
    const state = (first: unknown[], second: unknown[]) =>
      ({
        workspaces: [
          { id: 'a', layout: { panes: [{ id: 'p1', widgets: first }] } },
          { id: 'b', layout: { panes: [{ id: 'p1', widgets: second }] } },
        ],
      }) as unknown as WorkspaceState
    const panel = (id: string, symbol: string | null) => ({ id, kind: 'dom', group: 'A', symbol, config: {} })
    const before = state([panel('x', one)], [panel('y', two)])
    const after = alignGroupSymbols(before, state([], [panel('y', two), panel('x', one)]))
    expect(after.workspaces[1].layout.panes[0].widgets.map((widget) => widget.symbol)).toEqual([two, two])
  })
})

// 同步范围里的画图整份回写：带着旧快照回来的图要先照范围里眼下的画图校准，不然接着画一笔就盖掉别的图新增、删掉的线（#2365 复审）。
describe('带着旧绘图快照回到同步范围的图', () => {
  type Controller = ReturnType<typeof setup>['controller']
  const [one, two] = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM']
  const line = (id: string) =>
    ({
      id,
      kind: 'trend-line',
      points: [
        { time: 1, price: 10 },
        { time: 2, price: 11 },
      ],
      style: { color: '#ff0000', lineWidth: 1, lineStyle: 'solid' },
    }) as unknown as Drawing
  function charts(mode: 'off' | 'layout') {
    const env = setup()
    const { controller, workspaceId } = env
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p2', 'chart')!
    for (const id of [a, b]) controller.panelAction(id, { type: 'group', group: 'A' })
    controller.panelAction(a, { type: 'symbol', symbol: one })
    if (mode !== 'off') controller.panelAction(a, { type: 'drawingSync', mode })
    const draw = (id: string, ids: string[]) =>
      controller.panelAction(id, { type: 'drawings', symbol: one, drawings: ids.map(line) })
    const shown = (from: typeof controller, id: string) =>
      sharedDrawings(from.store.state.workspace.workspaces, id, one)?.map((item) => item.id) ?? []
    return { ...env, a, b, draw, shown }
  }
  // 画线 1，两图换品种，关掉乙，甲换回来改画图，撤销关闭。
  function reopen(mode: 'off' | 'layout', after: string[]) {
    const env = charts(mode)
    const { controller, workspaceId, a, b, draw } = env
    draw(a, ['dw_1'])
    if (mode === 'off') draw(b, ['dw_1'])
    controller.panelAction(a, { type: 'symbol', symbol: two })
    controller.closeWidgetTab(workspaceId, 'p2', 0)
    controller.panelAction(a, { type: 'symbol', symbol: one })
    draw(a, after)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    return env
  }

  it('甲新增了线：乙回来看到全部，接着画不盖掉', () => {
    const { storage, controller, a, b, draw, shown } = reopen('layout', ['dw_1', 'dw_2'])
    expect(shown(controller, b)).toEqual(['dw_1', 'dw_2'])
    draw(b, [...shown(controller, b), 'dw_3'])
    const reopened = withServiceConnections(createConsoleController(storage))
    expect(reopened.store.state.archiveStatus).toBe('saved')
    expect(shown(reopened, a)).toEqual(['dw_1', 'dw_2', 'dw_3'])
  })

  it('甲把线删光了：乙回来是空的，删掉的线不复活', () => {
    const { storage, controller, a, b, draw, shown } = reopen('layout', [])
    expect(shown(controller, b)).toEqual([])
    draw(b, [...shown(controller, b), 'dw_3'])
    expect(shown(withServiceConnections(createConsoleController(storage)), a)).toEqual(['dw_3'])
  })

  // 拿不准是不是删了时保留自己的线：只有快照那一刻与它同一份的在场图，才说得清这条线后来删了。
  it('甲有线、新开乙（没写过画图）、关甲再撤销：甲的线还在', () => {
    const { controller, workspaceId, a, draw, shown } = charts('layout')
    controller.closeWidgetTab(workspaceId, 'p2', 0)
    draw(a, ['dw_1'])
    controller.addWidget(workspaceId, 'p1', 'chart')
    controller.closeWidgetTab(workspaceId, 'p1', 0)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(shown(controller, a)).toEqual(['dw_1'])
  })

  it('关甲后在新开的乙上画一笔再撤销：两边的线都不丢', () => {
    const { controller, workspaceId, a, draw, shown } = charts('layout')
    controller.closeWidgetTab(workspaceId, 'p2', 0)
    draw(a, ['dw_1'])
    const added = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.panelAction(added, { type: 'group', group: 'A' })
    controller.closeWidgetTab(workspaceId, 'p1', 0)
    draw(added, [...shown(controller, added), 'dw_3'])
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect([...shown(controller, a)].sort()).toEqual(['dw_1', 'dw_3'])
    expect([...shown(controller, added)].sort()).toEqual(['dw_1', 'dw_3'])
  })

  // 界面上新开的图通常会拿到一份拷贝；这里直接造「在场图没有条目」的状态（纯函数）。
  const scoped = (...widgets: [string, string[] | null][]) =>
    ({
      workspaces: [
        {
          id: 'w',
          drawingSync: 'layout',
          layout: {
            panes: [
              {
                id: 'p1',
                widgets: widgets.map(([id, ids]) => ({
                  id,
                  kind: 'chart',
                  ...(ids ? { drawings: { [one]: ids.map(line) } } : {}),
                })),
              },
            ],
          },
        },
      ],
    }) as unknown as WorkspaceState
  const aligned = (previous: WorkspaceState, next: WorkspaceState, snapshot?: WorkspaceState) =>
    Object.fromEntries(
      alignSyncedDrawings(previous, next, snapshot?.workspaces[0].layout).workspaces[0].layout.panes[0].widgets.map(
        (widget) => [widget.id, widget.drawings?.[one]?.map((item) => item.id).sort() ?? []],
      ),
    )

  it('在场图没写过画图：回来的图的线不清掉', () => {
    const next = scoped(['b', null], ['a', ['dw_1']])
    expect(aligned(scoped(['b', null]), next, scoped(['a', ['dw_1']], ['b', null])).a).toEqual(['dw_1'])
    expect(aligned(scoped(['b', null]), next).a).toEqual(['dw_1'])
  })

  it('关掉以后在场图上另画了线：按 id 取并集，两边都写上', () => {
    const result = aligned(scoped(['b', ['dw_3']]), scoped(['b', ['dw_3']], ['a', ['dw_1']]), scoped(['a', ['dw_1']]))
    expect(result).toEqual({ a: ['dw_1', 'dw_3'], b: ['dw_1', 'dw_3'] })
  })

  it('快照里与它同一份的在场图删光了：回来的图跟着删', () => {
    const then = scoped(['a', ['dw_1']], ['b', ['dw_1']])
    expect(aligned(scoped(['b', null]), scoped(['b', null], ['a', ['dw_1']]), then).a).toEqual([])
  })

  it('没开同步：各图留自己那一份', () => {
    const { controller, a, b, shown } = reopen('off', ['dw_1', 'dw_2'])
    expect(shown(controller, a)).toEqual(['dw_1', 'dw_2'])
    expect(shown(controller, b)).toEqual(['dw_1'])
  })

  // 存档格式与 d5dbc57c4 一样：旧版本的读档校验不认空列表条目，写一条就把整份工作区判坏。
  it('同步下删光、撤销关闭、再开同步之后，存档里没有空列表条目', () => {
    const env = reopen('layout', [])
    const { storage, controller, workspaceId, a, b, draw } = env
    draw(b, ['dw_3'])
    draw(a, [])
    controller.closeWidgetTab(workspaceId, 'p2', 0)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    controller.panelAction(a, { type: 'drawingSync', mode: 'off' })
    controller.panelAction(a, { type: 'drawingSync', mode: 'global' })
    const stored = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!, (key, value: unknown) => {
      if (key === 'drawings' && value) expect(Object.values(value)).not.toContainEqual([])
      return value
    })
    expect(stored).toBeTruthy()
    // 读档校验与 d5dbc57c4 同一条（列表非空），重开不判坏。
    expect(withServiceConnections(createConsoleController(storage)).store.state.archiveStatus).toBe('saved')
  })

  it('撤销删除工作区（全局同步）：没有快照对得上，两边的线取并集', () => {
    const { controller, a, draw, shown } = charts('off')
    controller.panelAction(a, { type: 'drawingSync', mode: 'global' })
    const other = controller.createWorkspace('ws-other')!
    const far = controller.addWidget(other, controller.activeWorkspace().layout.panes[0].id, 'chart')!
    controller.panelAction(far, { type: 'drawingSync', mode: 'global' })
    draw(far, ['dw_1'])
    const saved = structuredClone(controller.store.state.workspace.workspaces.find((item) => item.id === other)!)
    controller.removeWorkspace(other)
    draw(a, ['dw_2'])
    expect(controller.restoreWorkspace(saved, 1)).toBe(true)
    expect([...shown(controller, far)].sort()).toEqual(['dw_1', 'dw_2'])
    expect([...shown(controller, a)].sort()).toEqual(['dw_1', 'dw_2'])
  })

  const at = (id: string, price: number) =>
    ({
      ...line(id),
      points: [
        { time: 1, price },
        { time: 2, price: 11 },
      ],
    }) as Drawing
  const own = (from: Controller, id: string) =>
    from.store.state.workspace.workspaces
      .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
      .find((widget) => widget.id === id)?.drawings?.[one]
  const reload = (storage: StoragePort) => withServiceConnections(createConsoleController(storage))

  it('跨工作区撤销关闭：在场图挪过的坐标不被旧快照换回去', () => {
    const { storage, controller, workspaceId, a } = charts('off')
    const other = controller.createWorkspace('ws-other')!
    const far = controller.addWidget(other, controller.activeWorkspace().layout.panes[0].id, 'chart')!
    for (const id of [a, far]) controller.panelAction(id, { type: 'drawingSync', mode: 'global' })
    const move = (id: string, price: number) =>
      controller.panelAction(id, { type: 'drawings', symbol: one, drawings: [at('dw_1', price)] })
    move(far, 10)
    const pane = controller.store.state.workspace.workspaces
      .find((item) => item.id === other)!
      .layout.panes.find((item) => item.widgets.some((widget) => widget.id === far))!.id
    controller.closeWidgetTab(other, pane, 0)
    expect(workspaceId).not.toBe(other)
    move(a, 20)
    expect(controller.undoLayout(other).ok).toBe(true)
    for (const from of [controller, reload(storage)])
      for (const id of [a, far]) expect(own(from, id)?.[0].points[0].price).toBe(20)
  })

  it.each([
    ['甲有线', ['dw_1']],
    ['甲没有线', [] as string[]],
  ])('撤销关掉两张图的一格（%s）：三张图拿到同一份，接着画不丢', (_, mine) => {
    const { storage, controller, workspaceId, a, b, draw } = charts('off')
    const c = controller.addWidget(workspaceId, 'p2', 'chart')!
    if (mine.length) draw(a, mine)
    draw(b, ['dw_2'])
    draw(c, ['dw_3'])
    controller.closePane(workspaceId, 'p2')
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    const all = [...mine, 'dw_2', 'dw_3']
    const ids = (from: Controller, id: string) =>
      own(from, id)
        ?.map((item) => item.id)
        .sort()
    for (const id of [a, b, c]) expect(ids(controller, id)).toEqual(all)
    draw(b, [...own(controller, b)!.map((item) => item.id), 'dw_4'])
    const reopened = reload(storage)
    for (const id of [a, b, c]) expect(ids(reopened, id)).toEqual([...all, 'dw_4'])
  })

  it('撤销关格：只跳过能证明被删的那张副本，别的图独立改过的那份保留', () => {
    const { controller, workspaceId, a, b, draw } = charts('off')
    const c = controller.addWidget(workspaceId, 'p2', 'chart')!
    const put = (id: string, items: Drawing[]) =>
      controller.panelAction(id, { type: 'drawings', symbol: one, drawings: items })
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    put(a, [at('x', 10)])
    controller.panelAction(a, { type: 'drawingSync', mode: 'off' })
    put(c, [at('x', 20), line('y')])
    controller.closePane(workspaceId, 'p2')
    draw(a, ['z'])
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    for (const id of [a, b, c])
      expect(
        own(controller, id)!
          .map((item) => `${item.id}@${item.points[0].price}`)
          .sort(),
      ).toEqual(['x@20', 'y@10', 'z@10'])
  })

  const many = (prefix: string) => Array.from({ length: 1000 }, (_, index) => `${prefix}_${index}`)
  const syncOf = (from: Controller, id: string) =>
    from.store.state.workspace.workspaces.find((item) => item.id === id)?.drawingSync

  it('撤销关闭时合起来存不下：照常撤销，各留各的，关掉同步并提示', () => {
    const { storage, controller, workspaceId, a, b, draw } = charts('off')
    expect(draw(a, many('a')).ok).toBe(true)
    expect(draw(b, many('b')).ok).toBe(true)
    controller.closeWidgetTab(workspaceId, 'p2', 0)
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    const notice = vi.fn()
    controller.onDrawingSyncDropped(notice)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(notice).toHaveBeenCalledTimes(1)
    const reopened = reload(storage)
    expect(reopened.store.state.archiveStatus).toBe('saved')
    expect(syncOf(reopened, workspaceId)).toBeUndefined()
    expect(own(reopened, a)).toHaveLength(1000)
    expect(own(reopened, b)).toHaveLength(1000)
  })

  // 撤回备份就是先删导入版、再 restoreWorkspace 放回原版（backup-sources.ts）。
  function overflowingPair() {
    const env = charts('off')
    const { controller, a, draw } = env
    controller.panelAction(a, { type: 'drawingSync', mode: 'global' })
    const other = controller.createWorkspace('ws-other')!
    const far = controller.addWidget(other, controller.activeWorkspace().layout.panes[0].id, 'chart')!
    controller.panelAction(far, { type: 'drawingSync', mode: 'global' })
    draw(far, many('a'))
    const saved = structuredClone(controller.store.state.workspace.workspaces.find((item) => item.id === other)!)
    controller.removeWorkspace(other)
    draw(a, many('b'))
    return { ...env, other, far, saved }
  }

  it('放回工作区时合起来存不下：照常放回，只关它的同步', () => {
    const { controller, workspaceId, a, other, far, saved } = overflowingPair()
    expect(controller.restoreWorkspace(saved, 1)).toBe(true)
    expect(syncOf(controller, other)).toBeUndefined()
    expect(syncOf(controller, workspaceId)).toBe('global')
    expect(own(controller, far)).toHaveLength(1000)
    expect(own(controller, a)).toHaveLength(1000)
  })

  it('试穿中导入一个合起来存不下的工作区：导入成功，试穿的改动不进存档', () => {
    const { storage, controller, workspaceId, saved } = overflowingPair()
    const who = { agent: 'script:x', agentName: 'x', workspaceId }
    let tried = ''
    controller.tryOn(who, () => {
      tried = controller.addWidget(workspaceId, 'p2', 'chart')!
      return { ok: true }
    })
    expect(tried).not.toBe('')
    expect(controller.importWorkspaceTab('ws-in', saved)).toBe('ws-in')
    controller.renameWorkspaceTab(workspaceId, '改个名')
    const widgets = reload(storage)
      .store.state.workspace.workspaces.flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
      .map((widget) => widget.id)
    expect(widgets).not.toContain(tried)
  })
  it.each([
    ['丙挪 x、丁挪 y', [20, 10], [10, 30]],
    ['两张换个次序', [10, 30], [20, 10]],
  ])('撤销关格：几张图各改了不同的线，逐条保留（%s）', (_, third, fourth) => {
    const { controller, workspaceId, a, b, draw } = charts('off')
    const c = controller.addWidget(workspaceId, 'p2', 'chart')!
    const d = controller.addWidget(workspaceId, 'p2', 'chart')!
    const put = (id: string, x: number, y: number) =>
      controller.panelAction(id, {
        type: 'drawings',
        symbol: one,
        drawings: [at('x', x), at('y', y)],
      })
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    put(a, 10, 10)
    controller.panelAction(a, { type: 'drawingSync', mode: 'off' })
    put(c, third[0], third[1])
    put(d, fourth[0], fourth[1])
    controller.closePane(workspaceId, 'p2')
    draw(a, ['z'])
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    for (const id of [a, b, c, d])
      expect(
        own(controller, id)!
          .map((item) => `${item.id}@${item.points[0].price}`)
          .sort(),
      ).toEqual(['x@20', 'y@30', 'z@10'])
  })

  // 合并规则本身：共同旧版、在场图删一些、回来的图各改一些，打乱次序结果一样。
  it('随机合并：只有一份独立改过的线取那一份，和回来的图的次序无关', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const random = seeded(seed)
      const ids = ['l1', 'l2', 'l3', 'l4']
      const old = ids.map((id) => at(id, 10))
      const deleted = new Set(ids.filter(() => random(3) === 0))
      const present = Array.from({ length: 1 + random(2) }, (_, index) => ({
        id: `p${index}`,
        present: true,
        list: old.filter((item) => !deleted.has(item.id)),
      }))
      const restored = Array.from({ length: 1 + random(4) }, (_, index) => ({
        id: `r${random(1000)}-${index}`,
        present: false,
        list: old.map((item) => (random(4) === 0 ? at(item.id, 20 + random(3)) : item)),
      }))
      const snapshot = () => old
      const merge = (charts: typeof restored) =>
        mergeSyncedDrawings(charts, snapshot)
          .map((item) => `${item.id}@${item.points[0].price}`)
          .sort()
      const result = merge([...present, ...restored])
      const shuffled = [...present, ...restored]
        .map((chart) => [random(1000), chart] as const)
        .sort((left, right) => left[0] - right[0])
        .map(([, chart]) => chart)
      expect(merge(shuffled), `seed ${seed}`).toEqual(result)
      for (const id of ids) {
        const mine = restored.flatMap((chart) => chart.list.filter((item) => item.id === id))
        const changed = mine.filter((item) => item.points[0].price !== 10)
        const got = result.filter((item) => item.startsWith(`${id}@`))
        if (!deleted.has(id)) expect(got, `seed ${seed}`).toEqual([`${id}@10`])
        else if (changed.length === 1) expect(got, `seed ${seed}`).toEqual([`${id}@${changed[0].points[0].price}`])
        else if (changed.length === 0) expect(got, `seed ${seed}`).toEqual([])
      }
    }
  })

  it.each(['closePane', 'closeWidgetTab'] as const)(
    '试穿里用 %s 关了图，导入一个合起来存不下的工作区：只关导入那个的同步',
    (close) => {
      const { storage, controller, workspaceId, a, other, saved } = overflowingPair()
      controller.removeWorkspace(other)
      controller.activateWorkspace(workspaceId)
      controller.panelAction(a, { type: 'drawingSync', mode: 'global' })
      controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => {
        if (close === 'closePane') controller.closePane(workspaceId, 'p2')
        else controller.closeWidgetTab(workspaceId, 'p2', 0)
        return { ok: true }
      })
      expect(controller.store.state.trial).not.toBeNull()
      expect(controller.importWorkspaceTab('ws-in', saved)).toBe('ws-in')
      const reopened = reload(storage)
      expect(syncOf(reopened, workspaceId)).toBe('global')
      expect(syncOf(reopened, 'ws-in')).toBeUndefined()
    },
  )

  // 甲两格两张图、乙一张图，全局同步，三图都有 x@10；试穿关掉甲的第二格，在剩下那张上改画图。
  function trialDrawing() {
    const env = charts('off')
    const { controller, workspaceId, a, b } = env
    controller.panelAction(a, { type: 'drawingSync', mode: 'global' })
    const other = controller.createWorkspace('ws-other')!
    const far = controller.addWidget(other, controller.activeWorkspace().layout.panes[0].id, 'chart')!
    controller.panelAction(far, { type: 'drawingSync', mode: 'global' })
    const put = (id: string, items: Drawing[]) =>
      controller.panelAction(id, { type: 'drawings', symbol: one, drawings: items })
    put(far, [at('x', 10)])
    controller.activateWorkspace(workspaceId)
    controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => {
      controller.closePane(workspaceId, 'p2')
      return { ok: true }
    })
    put(a, [at('x', 20), line('y')])
    const read = (from: Controller) =>
      [a, b, far].map((id) => own(from, id)?.map((item) => `${item.id}@${item.points[0].price}`))
    return { ...env, other, far, read }
  }
  const untouched = [['x@10'], ['x@10'], ['x@10']]

  it('试穿里挪线、画线：没接受前不进别的工作区和存档', () => {
    const { storage, read } = trialDrawing()
    expect(read(reload(storage))).toEqual(untouched)
  })

  it.each(['还原', '切走工作区'])('试穿里挪线、画线后%s：三张图都是试穿前的样子', (how) => {
    const { storage, controller, other, read } = trialDrawing()
    if (how === '还原') expect(controller.revertTrial().ok).toBe(true)
    else controller.activateWorkspace(other)
    expect(read(controller)).toEqual(untouched)
    expect(read(reload(storage))).toEqual(untouched)
  })

  it('试穿里挪线、画线后接受：别的工作区这时才收到', () => {
    const { storage, controller, a, far } = trialDrawing()
    expect(controller.acceptTrial().ok).toBe(true)
    const reopened = reload(storage)
    for (const id of [a, far])
      expect(own(reopened, id)?.map((item) => `${item.id}@${item.points[0].price}`)).toEqual(['x@20', 'y@10'])
  })

  it('试穿里新开的图接受后拿到别的工作区的线；关光原来的图不算删线', () => {
    const { storage, controller, workspaceId, a, far } = trialDrawing()
    controller.revertTrial()
    let added = ''
    controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => {
      controller.closePane(workspaceId, 'p2')
      controller.closePane(workspaceId, 'p1')
      const pane = controller.activeWorkspace().layout.panes[0].id
      added = controller.addWidget(workspaceId, pane, 'chart')!
      return { ok: true }
    })
    expect(own(controller, a)).toBeUndefined()
    expect(controller.acceptTrial().ok).toBe(true)
    const reopened = reload(storage)
    for (const id of [added, far]) expect(own(reopened, id)?.map((item) => item.id)).toEqual(['x'])
  })

  it.each([
    ['乙丙挪了', [20, 20, 10]],
    ['丙丁挪了', [10, 20, 20]],
  ])('撤销关格、没有共同旧版可比（%s）：两张一致的新坐标不被唯一的旧副本盖掉', (_, prices) => {
    const { controller, workspaceId, a, b, draw } = charts('off')
    const c = controller.addWidget(workspaceId, 'p2', 'chart')!
    const d = controller.addWidget(workspaceId, 'p2', 'chart')!
    const put = (id: string, price: number) =>
      controller.panelAction(id, { type: 'drawings', symbol: one, drawings: [at('x', price)] })
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    put(a, 10)
    controller.panelAction(a, { type: 'drawingSync', mode: 'off' })
    draw(a, ['z'])
    ;[b, c, d].forEach((id, index) => put(id, prices[index]))
    controller.closePane(workspaceId, 'p2')
    controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    for (const id of [a, b, c, d])
      expect(
        own(controller, id)!
          .map((item) => `${item.id}@${item.points[0].price}`)
          .sort(),
      ).toEqual(['x@20', 'z@10'])
  })

  // 甲一张图、乙一张图；接受时发给别的窗口的画图消息记在 sent 里。
  function trialPair(mine: Drawing[], theirs: Drawing[], mode: 'off' | 'global') {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const sent: unknown[] = []
    const channel = {
      postMessage: (message: unknown) => void sent.push(structuredClone(message)),
      onmessage: null as ((event: { data: unknown }) => void) | null,
      close: () => {},
    }
    const controller = withServiceConnections(
      createConsoleController(storage, undefined, undefined, { bridge: createLinkBridge(channel) }),
    )
    const workspaceId = controller.store.state.workspace.activeWorkspaceId
    const put = (id: string, items: Drawing[]) =>
      expect(controller.panelAction(id, { type: 'drawings', symbol: one, drawings: items }).ok).toBe(true)
    const sync = (id: string, value: 'off' | 'layout' | 'global') =>
      controller.panelAction(id, { type: 'drawingSync', mode: value })
    const other = controller.createWorkspace('ws-other')!
    const far = controller.addWidget(other, controller.activeWorkspace().layout.panes[0].id, 'chart')!
    sync(far, 'global')
    put(far, theirs)
    controller.activateWorkspace(workspaceId)
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    if (mine.length) put(a, mine)
    if (mode === 'global') sync(a, 'global')
    const tryNothing = () => {
      sent.length = 0
      controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => ({ ok: true }))
    }
    const shapes = (from: Controller, id: string) =>
      own(from, id)
        ?.map((item) => `${item.id}@${item.points[0].price}`)
        .sort() ?? []
    return { storage, controller, channel, workspaceId, a, far, put, sync, tryNothing, shapes, sent }
  }

  it('试穿里关掉原图、别的图开全局同步、再撤销关图，接受：两张图上都有原来的线', () => {
    const { storage, controller, workspaceId, a, sync, tryNothing, shapes } = trialPair([at('x', 10)], [], 'off')
    const b = controller.addWidget(workspaceId, 'p1', 'chart')!
    tryNothing()
    controller.closeWidgetTab(workspaceId, 'p1', 0)
    expect(sync(b, 'global').ok).toBe(true)
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    for (const id of [a, b]) expect(shapes(controller, id)).toEqual(['x@10'])
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, b]) expect(shapes(reload(storage), id)).toEqual(['x@10'])
  })

  it.each([false, true])('试穿里只关掉唯一有线的图，接受得了（留着市场深度面板：%s）', (withDom) => {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = withServiceConnections(createConsoleController(storage))
    const workspaceId = controller.store.state.workspace.activeWorkspaceId
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.panelAction(chart, { type: 'drawings', symbol: one, drawings: [at('x', 10)] })
    controller.panelAction(chart, { type: 'drawingSync', mode: 'global' })
    if (withDom) controller.addWidget(workspaceId, 'p1', 'dom')
    controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => ({ ok: true }))
    controller.closeWidgetTab(workspaceId, 'p1', 0)
    expect(controller.acceptTrial().ok).toBe(true)
    expect(controller.store.state.trial).toBeNull()
  })

  it.each([false, true])('接受以试穿里的名字、布局、同步开关为准（别的窗口动过存档：%s）', (elsewhere) => {
    const { storage, controller, workspaceId, a, sync, tryNothing } = trialPair([at('x', 10)], [], 'off')
    tryNothing()
    controller.renameWorkspaceTab(workspaceId, '复盘台')
    expect(sync(a, 'layout').ok).toBe(true)
    const added = controller.addWidget(workspaceId, 'p1', 'dom')!
    if (elsewhere) {
      const saved = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
      saved.workspaces.find((w: { id: string }) => w.id !== workspaceId).name = '别处改的'
      storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(saved))
    }
    expect(controller.acceptTrial().ok).toBe(true)
    const after = reload(storage).store.state.workspace.workspaces
    const mine = after.find((w) => w.id === workspaceId)!
    expect([mine.name, mine.drawingSync]).toEqual(['复盘台', 'layout'])
    expect(mine.layout.panes.flatMap((p) => p.widgets.map((w) => w.id))).toEqual([a, added])
    if (elsewhere) expect(after.map((w) => w.name)).toContain('别处改的')
  })

  it('试穿里别的窗口给这个工作区改了名、这边没改名，接受：用别处的新名字', () => {
    const { storage, controller, workspaceId, a, sync, tryNothing } = trialPair([at('x', 10)], [], 'off')
    tryNothing()
    expect(sync(a, 'layout').ok).toBe(true)
    const saved = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    saved.workspaces.find((w: { id: string }) => w.id === workspaceId).name = '别处改的'
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(saved))
    expect(controller.acceptTrial().ok).toBe(true)
    expect(reload(storage).activeWorkspace()).toMatchObject({ name: '别处改的', drawingSync: 'layout' })
  })

  it.each(['message', 'archive'] as const)(
    '试穿前无图，另一个窗口画、改、删一条线（先到的是 %s），接受：线不回来',
    (order) => {
      const env = twoWindows([], 'global')
      const { storage, controller, workspaceId, a, far, tryNothing, shapes, second } = env
      controller.closeWidgetTab(workspaceId, 'p1', 0)
      tryNothing()
      const added = controller.addWidget(workspaceId, 'p1', 'chart')!
      for (const drawings of [[at('z', 30)], [at('z', 40)], []]) {
        second.sent.length = 0
        expect(second.controller.panelAction(far, { type: 'drawings', symbol: one, drawings }).ok).toBe(true)
        const archive = () => controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
        const message = () => second.sent.forEach((data) => env.channel.onmessage?.({ data }))
        for (const deliver of order === 'archive' ? [archive, message] : [message, archive]) deliver()
      }
      expect(a).not.toBe(added)
      expect(controller.acceptTrial().ok).toBe(true)
      for (const id of [added, far]) {
        expect(shapes(controller, id).filter((line) => line.startsWith('z'))).toEqual([])
        expect(shapes(reload(storage), id).filter((line) => line.startsWith('z'))).toEqual([])
      }
    },
  )

  it.each([
    ['external-first', 'accept'],
    ['external-first', 'revert'],
    ['local-first', 'accept'],
    ['local-first', 'revert'],
  ])('两边都给试穿的工作区改名（%s）：接受用试穿名，还原用别处的名字（%s）', (order, end) => {
    const { storage, controller, workspaceId, tryNothing } = trialPair([at('x', 10)], [], 'off')
    tryNothing()
    const local = () => void controller.renameWorkspaceTab(workspaceId, '本地名')
    const external = () => {
      const saved = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
      saved.workspaces.find((w: { id: string }) => w.id === workspaceId).name = '外部名'
      storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(saved))
      controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
    }
    for (const change of order === 'local-first' ? [local, external] : [external, local]) change()
    expect(controller.activeWorkspace().name).toBe('本地名')
    if (end === 'accept') expect(controller.acceptTrial().ok).toBe(true)
    else expect(controller.revertTrial().ok).toBe(true)
    const expected = end === 'accept' ? '本地名' : '外部名'
    expect(controller.activeWorkspace().name).toBe(expected)
    expect(reload(storage).activeWorkspace().name).toBe(expected)
  })

  it.each([
    ['只收到最后的 C', []],
    ['收到 B，接受或还原时才读到 C', ['B']],
    ['依次收到 B、C', ['B', 'C']],
  ])('试穿里改名成 B，别处也改成 B 再改成 C（%s）：接受用 B，还原用 C', (_label, received) => {
    for (const end of ['accept', 'revert']) {
      const { storage, controller, workspaceId, tryNothing } = trialPair([at('x', 10)], [], 'off')
      tryNothing()
      controller.renameWorkspaceTab(workspaceId, 'B')
      const external = (name: string) => {
        const saved = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
        const found = saved.workspaces.find((w: { id: string }) => w.id === workspaceId)
        // 别处用 renameWorkspaceTab 改名的样子：自动名标记一起去掉。
        found.name = name
        delete found.autoName
        storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(saved))
      }
      const receive = () => controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
      for (const name of ['B', 'C']) {
        external(name)
        if (received.includes(name as never)) receive()
      }
      // 还原不读存档：没收到的在这之前到。
      if (end === 'revert') receive()
      expect(controller.activeWorkspace().name).toBe('B')
      if (end === 'accept') expect(controller.acceptTrial().ok).toBe(true)
      else expect(controller.revertTrial().ok).toBe(true)
      const expected = end === 'accept' ? 'B' : 'C'
      expect(controller.activeWorkspace().name).toBe(expected)
      expect(reload(storage).activeWorkspace().name).toBe(expected)
    }
  })

  it('试穿里挪了线又换掉原图，接受：新坐标留着', () => {
    const { storage, controller, workspaceId, a, far, put, tryNothing, shapes, sent } = trialPair(
      [at('x', 10)],
      [at('x', 10)],
      'global',
    )
    tryNothing()
    put(a, [at('x', 20)])
    const added = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.closeWidgetTab(workspaceId, 'p1', 0)
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [added, far]) expect(shapes(reload(storage), id)).toEqual(['x@20'])
    expect(sent.at(-1)).toMatchObject({ type: 'drawings', drawings: [{ id: 'x', points: [{ price: 20 }, {}] }] })
  })

  it('试穿里关了同步单独改、再打开，接受：别的工作区独有的线还在', () => {
    const { storage, controller, a, far, put, sync, tryNothing, shapes } = trialPair(
      [at('x', 10)],
      [at('x', 10)],
      'global',
    )
    tryNothing()
    sync(a, 'off')
    put(a, [at('y', 30)])
    sync(a, 'global')
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['x@10', 'y@30'])
  })

  it('试穿里第一次打开全局同步，接受：发给别的窗口的是合好的整份', () => {
    const { controller, a, sync, tryNothing, sent } = trialPair([at('y', 30)], [at('x', 10)], 'off')
    tryNothing()
    sync(a, 'global')
    expect(sent).toEqual([])
    expect(controller.acceptTrial().ok).toBe(true)
    const drawings = sent.filter((message) => (message as { type: string }).type === 'drawings') as {
      drawings: Drawing[]
    }[]
    expect(drawings.length).toBeGreaterThan(0)
    for (const message of drawings) expect(message.drawings.map((item) => item.id).sort()).toEqual(['x', 'y'])
  })

  it('试穿里删光了线：读图不从别的工作区拿回来，接受后两边都是空的', () => {
    const { storage, controller, a, far, put, tryNothing, shapes } = trialPair([at('x', 10)], [at('x', 10)], 'global')
    tryNothing()
    put(a, [])
    expect(sharedDrawings(controller.store.state.workspace.workspaces, a, one)).toBeUndefined()
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual([])
  })

  // 两个窗口共用一份存档：这个窗口在甲上试穿，另一个窗口开着乙。
  function secondWindow(storage: StoragePort, other: string) {
    const sent: unknown[] = []
    const channel = {
      postMessage: (message: unknown) => void sent.push(structuredClone(message)),
      onmessage: null as ((event: { data: unknown }) => void) | null,
      close: () => {},
    }
    const controller = withServiceConnections(
      createConsoleController(storage, undefined, undefined, { bridge: createLinkBridge(channel) }),
    )
    controller.activateWorkspace(other)
    return { controller, sent, channel }
  }

  function twoWindows(mine: Drawing[], mode: 'off' | 'global') {
    const env = trialPair(mine, [at('x', 10)], mode)
    const other = env.controller.store.state.workspace.workspaces.find((item) => item.id !== env.workspaceId)!.id
    const second = secondWindow(env.storage, other)
    // 另一个窗口在乙上画完，存档和广播按给定次序到这边。
    const drawThere = (order: 'archive' | 'message', add: Drawing) => {
      second.sent.length = 0
      const had = sharedDrawings(second.controller.store.state.workspace.workspaces, env.far, one) ?? []
      second.controller.panelAction(env.far, { type: 'drawings', symbol: one, drawings: [...had, add] })
      const archive = () => env.controller.receiveArchive(env.storage.getItem(WORKSPACE_STORAGE_KEY))
      const message = () => second.sent.forEach((data) => env.channel.onmessage?.({ data }))
      if (order === 'archive') [archive, message].forEach((deliver) => deliver())
      else [message, archive].forEach((deliver) => deliver())
    }
    return { ...env, second, drawThere }
  }

  it.each(['archive', 'message'] as const)('试穿里首次开全局同步，另一窗同时画了线（%s 先到）：三条都在', (order) => {
    const { storage, controller, a, far, sync, tryNothing, shapes, drawThere } = twoWindows([at('y', 30)], 'off')
    tryNothing()
    sync(a, 'global')
    drawThere(order, at('z', 40))
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['x@10', 'y@30', 'z@40'])
  })

  it.each(['archive', 'message'] as const)('试穿里删光了线，另一窗同时加线（%s 先到）：只剩新加的', (order) => {
    const { storage, controller, a, far, put, tryNothing, shapes, drawThere } = twoWindows([at('x', 10)], 'global')
    tryNothing()
    put(a, [])
    drawThere(order, at('z', 40))
    expect(sharedDrawings(controller.store.state.workspace.workspaces, a, one)).toBeUndefined()
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['z@40'])
  })

  it('甲一直关着同步，接受加图的试穿：不发画图消息，另一窗刚画的线不被盖掉', () => {
    const { storage, controller, workspaceId, far, sent, tryNothing, shapes, second, drawThere } = twoWindows([], 'off')
    tryNothing()
    controller.addWidget(workspaceId, 'p2', 'chart')
    sent.length = 0
    expect(controller.acceptTrial().ok).toBe(true)
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
    drawThere('archive', at('z', 40))
    for (const data of sent) second.channel.onmessage?.({ data })
    expect(shapes(reload(storage), far)).toEqual(['x@10', 'z@40'])
  })

  it('另一窗的广播先到、存档事件没到时加一张图：它刚保存的线还在', () => {
    const { storage, controller, channel, workspaceId, a, far, tryNothing, shapes, second } = twoWindows(
      [at('x', 10)],
      'global',
    )
    tryNothing()
    second.sent.length = 0
    second.controller.panelAction(far, { type: 'drawings', symbol: one, drawings: [at('x', 10), at('z', 40)] })
    second.sent.forEach((data) => channel.onmessage?.({ data }))
    controller.addWidget(workspaceId, 'p2', 'chart')
    expect(shapes(reload(storage), far)).toEqual(['x@10', 'z@40'])
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['x@10', 'z@40'])
  })

  it('另一窗删光了共用线，试穿里只关开一次同步：不把删掉的线带回去', () => {
    const { storage, controller, channel, a, far, sync, tryNothing, shapes, second, sent } = twoWindows(
      [at('x', 10)],
      'global',
    )
    tryNothing()
    second.sent.length = 0
    second.controller.panelAction(far, { type: 'drawings', symbol: one, drawings: [] })
    controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
    second.sent.forEach((data) => channel.onmessage?.({ data }))
    sync(a, 'off')
    sync(a, 'global')
    sent.length = 0
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual([])
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
  })

  it('接受时读不到存档：返回失败、试穿和记下的步骤都留着，再接受一次就成', () => {
    const { storage, controller, a, far, put, tryNothing, shapes, sent } = trialPair(
      [at('x', 10)],
      [at('x', 10)],
      'global',
    )
    tryNothing()
    put(a, [at('x', 20)])
    const read = storage.getItem
    const before = read(WORKSPACE_STORAGE_KEY)
    storage.getItem = (key: string) => {
      if (key === WORKSPACE_STORAGE_KEY) throw new Error('readFailed')
      return read(key)
    }
    expect(controller.acceptTrial()).toMatchObject({ ok: false })
    storage.getItem = read
    expect(controller.store.state.trial).not.toBeNull()
    expect(read(WORKSPACE_STORAGE_KEY)).toBe(before)
    expect(sent).toEqual([])
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['x@20'])
  })

  // 另一个窗口在乙上做一步，存档、广播依次到这边。
  function there(env: ReturnType<typeof twoWindows>, run: (controller: Controller) => void) {
    env.second.sent.length = 0
    run(env.second.controller)
    env.controller.receiveArchive(env.storage.getItem(WORKSPACE_STORAGE_KEY))
    env.second.sent.forEach((data) => env.channel.onmessage?.({ data }))
  }
  const clear = (env: ReturnType<typeof twoWindows>) =>
    there(env, (other) => other.panelAction(env.far, { type: 'drawings', symbol: one, drawings: [] }))

  it('甲开试穿前就单独挪过同 id 的线，乙删光后甲开同步：甲那份算新增', () => {
    const env = twoWindows([at('x', 10)], 'global')
    const { storage, controller, a, far, put, sync, tryNothing, shapes } = env
    sync(a, 'off')
    put(a, [at('x', 20)])
    tryNothing()
    clear(env)
    sync(a, 'global')
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['x@20'])
  })

  it('乙试穿中途才开全局同步再删光，甲只关开同步：删掉的共用线不回来', () => {
    const env = twoWindows([at('x', 10)], 'global')
    const { storage, controller, a, far, sync, tryNothing, shapes, sent } = env
    there(env, (other) => other.panelAction(far, { type: 'drawingSync', mode: 'off' }))
    tryNothing()
    there(env, (other) => other.panelAction(far, { type: 'drawingSync', mode: 'global' }))
    clear(env)
    sync(a, 'off')
    sync(a, 'global')
    sent.length = 0
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual([])
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
  })

  const leave = (env: ReturnType<typeof twoWindows>) =>
    there(env, (other) => other.panelAction(env.far, { type: 'drawingSync', mode: 'off' }))

  it('甲试穿时乙画了线、退出同步再清空：甲接受后那条线还在', () => {
    const env = twoWindows([at('x', 10)], 'global')
    const { storage, controller, a, far, tryNothing, shapes, sent } = env
    tryNothing()
    there(env, (other) =>
      other.panelAction(far, { type: 'drawings', symbol: one, drawings: [at('x', 10), at('z', 40)] }),
    )
    leave(env)
    clear(env)
    sent.length = 0
    expect(controller.acceptTrial().ok).toBe(true)
    expect(shapes(reload(storage), a)).toEqual(['x@10', 'z@40'])
    expect(shapes(reload(storage), far)).toEqual([])
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
  })

  it('甲试穿时乙同步着删光、再退出：甲接受后那条线不回来', () => {
    const env = twoWindows([at('x', 10)], 'global')
    const { storage, controller, a, far, tryNothing, shapes } = env
    tryNothing()
    clear(env)
    leave(env)
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual([])
  })

  it('甲在广播与存档两次投递之间开全局同步：接受后乙刚画的线还在', () => {
    const env = twoWindows([at('y', 30)], 'off')
    const { storage, controller, channel, a, far, sync, tryNothing, shapes, second } = env
    there(env, (other) => other.panelAction(far, { type: 'drawingSync', mode: 'global' }))
    there(env, (other) => other.panelAction(far, { type: 'drawings', symbol: one, drawings: [at('x', 10)] }))
    tryNothing()
    second.sent.length = 0
    second.controller.panelAction(far, { type: 'drawings', symbol: one, drawings: [at('x', 10), at('z', 40)] })
    second.sent.forEach((data) => channel.onmessage?.({ data }))
    sync(a, 'global')
    controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id)).toEqual(['x@10', 'y@30', 'z@40'])
  })

  it('试穿中恢复删掉的全局工作区：接受后它独有的线还在', () => {
    const { storage, controller, a, far, put, sync, tryNothing, shapes } = trialPair([], [at('z', 40)], 'off')
    const saved = controller.store.state.workspace.workspaces.find((workspace) =>
      workspace.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === far)),
    )!
    controller.removeWorkspace(saved.id)
    sync(a, 'global')
    tryNothing()
    put(a, [at('y', 30)])
    expect(controller.restoreWorkspace(saved, 1)).toBe(true)
    expect(controller.store.state.trial).not.toBeNull()
    expect(controller.acceptTrial().ok).toBe(true)
    expect(shapes(reload(storage), far)).toEqual(['y@30', 'z@40'])
    expect(shapes(reload(storage), a)).toEqual(['y@30', 'z@40'])
  })

  // 甲开着全局同步试穿，期间恢复删掉的全局工作区乙。
  function restoredInTrial(theirs: Drawing[], mine: Drawing[] = [at('x', 10)]) {
    const env = trialPair(mine, theirs, 'off')
    const { controller, a, far, sync, tryNothing } = env
    const saved = controller.store.state.workspace.workspaces.find((workspace) =>
      workspace.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === far)),
    )!
    controller.removeWorkspace(saved.id)
    sync(a, 'global')
    tryNothing()
    return { ...env, saved, restore: () => expect(controller.restoreWorkspace(saved, 1)).toBe(true) }
  }

  it.each([
    ['空的乙', [], ['x@10', 'y@30'], ['x@10']],
    ['有 z 的乙', [at('z', 40)], ['x@10', 'y@30', 'z@40'], ['x@10', 'z@40']],
  ])('试穿中恢复全局工作区（%s）：接受、还原后两边同一组线，再从乙追加不丢线', (_name, theirs, kept, undone) => {
    for (const accept of [true, false]) {
      const { storage, controller, a, far, put, shapes, saved, restore } = restoredInTrial(theirs)
      put(a, [at('x', 10), at('y', 30)])
      restore()
      if (accept) expect(controller.acceptTrial().ok).toBe(true)
      else expect(controller.revertTrial().ok).toBe(true)
      const want = accept ? kept : undone
      for (const id of [a, far]) expect(shapes(controller, id).sort()).toEqual(want)
      controller.activateWorkspace(saved.id)
      const had = sharedDrawings(controller.store.state.workspace.workspaces, far, one) ?? []
      put(far, [...had, at('w', 50)])
      for (const id of [a, far]) expect(shapes(reload(storage), id).sort()).toEqual([...want, 'w@50'].sort())
    }
  })

  it('试穿中恢复全局工作区后直接重开页面：两边同一组线', () => {
    const { storage, a, far, put, shapes, restore } = restoredInTrial([at('z', 40)])
    put(a, [at('x', 10), at('y', 30)])
    restore()
    for (const id of [a, far]) expect(shapes(reload(storage), id).sort()).toEqual(['x@10', 'z@40'])
  })

  it('试穿中恢复的工作区与甲合起来超限：关掉它的同步，两边的线都留着', () => {
    const many = (prefix: string) => Array.from({ length: 1000 }, (_, index) => at(prefix + index, 10))
    const { storage, controller, a, far, sync, tryNothing } = trialPair(many('b'), many('a'), 'off')
    const saved = controller.store.state.workspace.workspaces.find((workspace) =>
      workspace.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === far)),
    )!
    controller.removeWorkspace(saved.id)
    sync(a, 'global')
    tryNothing()
    let dropped = 0
    controller.onDrawingSyncDropped(() => dropped++)
    expect(controller.restoreWorkspace(saved, 1)).toBe(true)
    expect(dropped).toBe(1)
    const reopened = reload(storage)
    reopened.activateWorkspace(saved.id)
    const [first, ...rest] = own(reopened, far)!
    const moved = [at(first.id, 20), ...rest]
    expect(reopened.panelAction(far, { type: 'drawings', symbol: one, drawings: moved }).ok).toBe(true)
    const again = reload(storage)
    expect(own(again, a)).toHaveLength(1000)
    expect(own(again, far)).toHaveLength(1000)
    expect(own(again, a)!.every((drawing) => drawing.id.startsWith('b'))).toBe(true)
  })

  it.each(['还原', '切走'])('试穿中恢复全局工作区后%s：两边各自原来的坐标都留着', (how) => {
    const { storage, controller, a, far, shapes, saved, restore } = restoredInTrial([at('x', 20), at('z', 40)])
    restore()
    if (how === '还原') expect(controller.revertTrial().ok).toBe(true)
    else controller.activateWorkspace(saved.id)
    expect(shapes(reload(storage), a)).toEqual(['x@10', 'z@40'])
    expect(shapes(reload(storage), far)).toEqual(['x@20', 'z@40'])
  })

  it('对齐不把试穿里明确删掉的线补回来', () => {
    const { storage, controller, a, far, put, shapes, restore } = restoredInTrial([at('x', 10), at('z', 40)])
    put(a, [at('y', 30)])
    restore()
    expect(controller.acceptTrial().ok).toBe(true)
    for (const id of [a, far]) expect(shapes(reload(storage), id).sort()).toEqual(['y@30', 'z@40'])
  })

  describe('试穿中接连恢复两个全局工作区：要么整个合进来，要么像没发生', () => {
    const many = (prefix: string, count: number, price: number) =>
      Array.from({ length: count }, (_, index) => at(prefix + index, price))

    // 甲 1000 条 x（坐标位数长），乙同样的 id 另一套坐标，丙是 z。甲加丙超限，甲加乙不超。
    function run(order: ('乙' | '丙')[], zCount: number, end: '重开' | '接受' | '还原' | '切走') {
      const { storage, controller, workspaceId } = setup()
      const sync = (id: string) => controller.panelAction(id, { type: 'drawingSync', mode: 'global' })
      const put = (id: string, drawings: Drawing[]) =>
        expect(controller.panelAction(id, { type: 'drawings', symbol: one, drawings }).ok).toBe(true)
      const away = (name: string, drawings: Drawing[]) => {
        const id = controller.createWorkspace(name)!
        const chart = controller.addWidget(id, controller.activeWorkspace().layout.panes[0].id, 'chart')!
        sync(chart)
        put(chart, drawings)
        const saved = controller.store.state.workspace.workspaces.find((workspace) => workspace.id === id)!
        controller.removeWorkspace(id)
        return { id, chart, saved }
      }
      const others = { 乙: away('ws-b', many('x', 1000, 20)), 丙: away('ws-c', many('z', zCount, 10)) }
      controller.activateWorkspace(workspaceId)
      const a = controller.addWidget(workspaceId, 'p1', 'chart')!
      put(a, many('x', 1000, 12345.12345678901))
      sync(a)
      let prompts = 0
      controller.onDrawingSyncDropped(() => prompts++)
      controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId }, () => ({ ok: true }))
      order.forEach((name, index) => expect(controller.restoreWorkspace(others[name].saved, index + 1)).toBe(true))
      if (end === '接受') expect(controller.acceptTrial().ok).toBe(true)
      if (end === '还原') expect(controller.revertTrial().ok).toBe(true)
      if (end === '切走') controller.activateWorkspace(others.乙.id)
      const read = () => {
        const from = reload(storage)
        return [a, others.乙.chart, others.丙.chart].map((id) => ({
          sync: from.store.state.workspace.workspaces.find((workspace) =>
            workspace.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === id)),
          )!.drawingSync,
          ids: (own(from, id) ?? []).map((drawing) => drawing.id).sort(),
        }))
      }
      const after = read()
      // 重开后从乙挪一条：各图一条不少。
      const reopened = reload(storage)
      reopened.activateWorkspace(others.乙.id)
      const [first, ...rest] = sharedDrawings(reopened.store.state.workspace.workspaces, others.乙.chart, one)!
      const moved = [at(first.id, 30), ...rest]
      expect(reopened.panelAction(others.乙.chart, { type: 'drawings', symbol: one, drawings: moved }).ok).toBe(true)
      expect(read()).toEqual(after)
      return { after, prompts }
    }

    const ids = (...lists: Drawing[][]) =>
      lists
        .flat()
        .map((drawing) => drawing.id)
        .sort()
    const x = many('x', 1000, 1)
    const on = (lines: string[]) => ({ sync: 'global', ids: lines })
    const off = (lines: string[]) => ({ sync: undefined, ids: lines })

    it.each(['重开', '接受', '还原', '切走'] as const)('先乙后丙，%s：只有丙退出，各图原样', (end) => {
      expect(run(['乙', '丙'], 981, end)).toEqual({
        after: [on(ids(x)), on(ids(x)), off(ids(many('z', 981, 1)))],
        prompts: 1,
      })
    })

    it('先丙后乙：丙退出，乙照常合进来', () => {
      expect(run(['丙', '乙'], 981, '重开')).toEqual({
        after: [on(ids(x)), on(ids(x)), off(ids(many('z', 981, 1)))],
        prompts: 1,
      })
    })

    it('丙减到合得下：三张图同一组线，不提示', () => {
      const all = on(ids(x, many('z', 870, 1)))
      expect(run(['乙', '丙'], 870, '重开')).toEqual({ after: [all, all, all], prompts: 0 })
    })
  })

  it('接受时甲自己都放不下步骤和正式布局的线：不接受，留在试穿里，一条不动', () => {
    const many = (prefix: string) => Array.from({ length: 1000 }, (_, index) => at(prefix + index, 10))
    const env = twoWindows([], 'global')
    const { storage, controller, a, far, put, tryNothing } = env
    tryNothing()
    put(a, many('m'))
    there(env, (other) => other.panelAction(far, { type: 'drawings', symbol: one, drawings: many('o') }))
    expect(controller.acceptTrial()).toMatchObject({ ok: false })
    expect(controller.store.state.trial).not.toBeNull()
    expect(own(controller, a)!.every((drawing) => drawing.id.startsWith('m'))).toBe(true)
    expect(own(reload(storage), far)!.every((drawing) => drawing.id.startsWith('o'))).toBe(true)
    expect(own(reload(storage), far)).toHaveLength(1000)
  })

  // 甲乙全局同步、同一条线两种坐标（乙的长），上限刚好让乙放不下再多一条。
  function nearlyFull() {
    const env = restoredInTrial([at('x', 12345.12345678901)])
    env.restore()
    expect(env.controller.revertTrial().ok).toBe(true)
    let prompts = 0
    env.controller.onDrawingSyncDropped(() => prompts++)
    drawingsLimit.bytes = JSON.stringify({ [one]: [at('x', 12345.12345678901), at('z', 5)] }).length - 1
    env.tryNothing()
    env.put(env.a, [at('x', 10), at('z', 5)])
    const syncOfChart = (id: string) =>
      reload(env.storage).store.state.workspace.workspaces.find((workspace) =>
        workspace.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === id)),
      )!.drawingSync
    return { ...env, syncOfChart, prompted: () => prompts }
  }

  it('接受时别处有一张放不下：别处一张不动、不广播，步骤只留在甲自己的图，甲退出同步', () => {
    const { storage, controller, a, far, shapes, sent, syncOfChart, prompted } = nearlyFull()
    sent.length = 0
    expect(controller.acceptTrial().ok).toBe(true)
    expect(shapes(reload(storage), a)).toEqual(['x@10', 'z@5'])
    expect(shapes(reload(storage), far)).toEqual(['x@12345.12345678901'])
    expect([syncOfChart(a), syncOfChart(far)]).toEqual([undefined, 'global'])
    expect(prompted()).toBe(1)
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
  })

  it('试穿在别处、有一张放得下一张放不下：两张都不动，步骤只在试穿的图上', () => {
    const long = 12345.12345678901
    const env = restoredInTrial([at('x', 20)], [at('x', long)])
    const { storage, controller, a, far, shapes, sync, put, saved, sent } = env
    env.restore()
    expect(controller.revertTrial().ok).toBe(true)
    // 第三个工作区：试穿里恢复，跟乙一样的坐标，甲的坐标不动。
    const id = controller.createWorkspace('ws-third')!
    const third = controller.addWidget(id, controller.activeWorkspace().layout.panes[0].id, 'chart')!
    put(third, [at('x', 20)])
    sync(third, 'off')
    const away = { ...controller.store.state.workspace.workspaces.find((w) => w.id === id)!, drawingSync: 'global' }
    controller.removeWorkspace(id)
    controller.activateWorkspace(env.workspaceId)
    env.tryNothing()
    expect(controller.restoreWorkspace(away as typeof saved, 2)).toBe(true)
    expect(controller.revertTrial().ok).toBe(true)
    drawingsLimit.bytes = JSON.stringify({ [one]: [at('x', long), at('z', 5)] }).length - 1
    controller.activateWorkspace(saved.id)
    controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId: saved.id }, () => ({ ok: true }))
    put(far, [at('x', 20), at('z', 5)])
    sent.length = 0
    expect(controller.acceptTrial().ok).toBe(true)
    expect(shapes(reload(storage), far)).toEqual(['x@20', 'z@5'])
    expect(shapes(reload(storage), a)).toEqual([`x@${long}`])
    expect(shapes(reload(storage), third)).toEqual(['x@20'])
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
  })

  it('别处放不下、甲关掉同步换成空图：新增的线没处放，接受不成功', () => {
    const { storage, controller, workspaceId, a, far, shapes, sync, sent } = nearlyFull()
    const pane = controller
      .activeWorkspace()
      .layout.panes.find((item) => item.widgets.some((widget) => widget.id === a))!
    sync(a, 'off')
    const empty = controller.addWidget(workspaceId, pane.id, 'chart')!
    const widgets = controller.activeWorkspace().layout.panes.find((item) => item.id === pane.id)!.widgets
    controller.closeWidgetTab(
      workspaceId,
      pane.id,
      widgets.findIndex((widget) => widget.id === a),
    )
    sent.length = 0
    expect(controller.acceptTrial()).toMatchObject({ ok: false, message: expect.stringContaining('没处放') })
    expect(controller.store.state.trial).not.toBeNull()
    expect(shapes(controller, empty)).toEqual([])
    expect(shapes(reload(storage), far)).toEqual(['x@12345.12345678901'])
    expect(sent.filter((message) => (message as { type: string }).type === 'drawings')).toEqual([])
  })

  it('别处放不下、甲的图又已关掉：接受不成功，还原后一条不丢', () => {
    const { storage, controller, workspaceId, a, far, shapes, prompted } = nearlyFull()
    const pane = controller
      .activeWorkspace()
      .layout.panes.find((item) => item.widgets.some((widget) => widget.id === a))!
    controller.closeWidgetTab(
      workspaceId,
      pane.id,
      pane.widgets.findIndex((widget) => widget.id === a),
    )
    expect(controller.acceptTrial()).toMatchObject({ ok: false })
    expect(controller.store.state.trial).not.toBeNull()
    expect(prompted()).toBe(0)
    expect(controller.revertTrial().ok).toBe(true)
    expect(shapes(reload(storage), a)).toEqual(['x@10'])
    expect(shapes(reload(storage), far)).toEqual(['x@12345.12345678901'])
  })

  it('上限调小后跑同样的随机动作：全局图的线 id 一直一样，没删的线至少还有一份', () => {
    const count = Number(process.env.DRAWING_SYNC_SEEDS ?? 600)
    const first = Number(process.env.DRAWING_SYNC_FIRST ?? 1)
    drawingsLimit.bytes = 400
    for (let seed = first; seed < first + count; seed++) randomRun(seed, 40, 400)
  })

  // 带固定种子的随机操作。DRAWING_SYNC_SEEDS 调大可以多跑。
  it('随机画、关、开、撤销、换同步方式、重开：线不丢、坐标不回滚、范围内各图一致', () => {
    const seeds = Number(process.env.DRAWING_SYNC_SEEDS ?? 600)
    let dropped = 0
    const first = Number(process.env.DRAWING_SYNC_FIRST ?? 1)
    for (let seed = first; seed < first + seeds; seed++) dropped += randomRun(seed, 40)
    // 超限那条路确实走到过。
    expect(dropped).toBeGreaterThan(0)
  }, 600_000)

  function seeded(seed: number) {
    let state = seed
    return (n: number) => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) % n
    }
  }

  // limit 给了就把画图上限调小，只查超限时也要守住的两条。
  function randomRun(seed: number, steps: number, limit?: number) {
    const random = seeded(seed)
    const pick = <T>(items: readonly T[]) => items[random(items.length)]
    const env = setup()
    const { storage, workspaceId } = env
    let dropped = 0
    const listen = (from: Controller) => {
      from.onDrawingSyncDropped(() => dropped++)
      return from
    }
    let incoming: unknown = () => {}
    const open = () => {
      const channel = { postMessage: () => {}, onmessage: null as unknown, close: () => {} }
      const opened = listen(
        withServiceConnections(
          createConsoleController(storage, undefined, undefined, { bridge: createLinkBridge(channel as never) }),
        ),
      )
      incoming = channel.onmessage
      return opened
    }
    env.controller.dispose()
    let controller: Controller = open()
    const other = controller.createWorkspace('ws-other')!
    const workspaces = () => controller.store.state.workspace.workspaces
    const panesOf = (id: string) => workspaces().find((item) => item.id === id)?.layout.panes ?? []
    const chartsOf = () =>
      workspaces().flatMap((workspace) =>
        workspace.layout.panes.flatMap((pane) =>
          pane.widgets.flatMap((widget, index) =>
            widget.kind === 'chart' ? [{ workspace, pane, widget, index }] : [],
          ),
        ),
      )
    const add = (id: string) => {
      const panes = panesOf(id)
      if (panes.length && chartsOf().length < 4) controller.addWidget(id, pick(panes).id, 'chart')
    }
    add(workspaceId)
    add(workspaceId)
    if (random(2)) add(other)
    const modes = ['off', 'layout', 'global'] as const
    const setMode = () => {
      // 试穿时人只能改试穿中那个工作区的开关。
      const inTrial = controller.store.state.trial?.workspaceId
      const chart = chartsOf().filter(({ workspace }) => !inTrial || workspace.id === inTrial)
      if (chart.length) controller.panelAction(pick(chart).widget.id, { type: 'drawingSync', mode: pick(modes) })
    }
    setMode()
    setMode()
    // 开局之一：两边共用一条线后，有一边关掉同步单独挪它（同 id、坐标不同）。
    if (random(2)) {
      const [mine] = chartsOf().filter(({ workspace }) => workspace.id === workspaceId)
      const [theirs] = chartsOf().filter(({ workspace }) => workspace.id === other)
      if (mine && theirs) {
        const sync = (id: string, mode: 'off' | 'global') => controller.panelAction(id, { type: 'drawingSync', mode })
        const put = (id: string, price: number) =>
          controller.panelAction(id, { type: 'drawings', symbol: one, drawings: [at('dw_0', price)] })
        sync(mine.widget.id, 'global')
        sync(theirs.widget.id, 'global')
        put(mine.widget.id, 10)
        const alone = random(2) ? mine.widget.id : theirs.widget.id
        sync(alone, 'off')
        put(alone, 50)
      }
    }

    const lists = () => new Map(chartsOf().map(({ widget }) => [widget.id, structuredClone(widget.drawings ?? {})]))
    let deleted = new Set<string>()
    const known = new Map<string, ReturnType<typeof lists> extends Map<string, infer V> ? V : never>()
    let saved: { workspace: ReturnType<typeof workspaces>[number]; index: number } | null = null
    let next = 0
    const trail: string[] = []

    let imported = 0
    let atTrial = new Map(known)
    let drawnAtTrial = lists()
    let deletedAtTrial = new Set<string>()
    // 试穿里在同步范围内做过的画、挪（价格）、删（null），按线 id 记最后一次。
    // 另一个窗口画的：试穿还原不该把它们拿掉。
    const remote = new Set<string>()
    const theirLines = new Map<string, string>()
    // 另一窗的存档事件还没到：这段时间这边没开着的那份是旧的，不比各图一致。
    let pending = false
    const receive = () => {
      controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
      pending = false
    }
    let sharedAtTrial = new Set<string>()
    let clearedThere = new Set<string>()
    let toggledThere = false
    // 试穿里恢复过工作区：还原时按撤销重做的老规矩重新对齐，同一条线可能换成另一份坐标。
    let restoredThere = false
    // 试穿里记下的步骤：键是「品种 线id」，值是价格，删了是 null。
    let inSync = new Map<string, number | null>()
    // 试穿开始时甲开没开全局同步。
    let globalAtTrial = false
    // 试穿结束时对齐后，同一个 id 各图坐标不同的（各自独立画的）：之后只比它在不在。
    const forked = new Set<string>()
    const prices = (list: readonly Drawing[] | undefined) =>
      (list ?? []).map((d) => `${d.id}@${d.points[0].price}`).sort()
    const linesIn = (where: (workspace: ReturnType<typeof workspaces>[number]) => boolean, from = workspaces()) => {
      const lines = new Map<string, readonly Drawing[]>()
      for (const workspace of from.filter(where))
        for (const widget of workspace.layout.panes.flatMap((pane) => pane.widgets))
          for (const [symbol, list] of Object.entries(widget.drawings ?? {}))
            if (!lines.has(symbol)) lines.set(symbol, list)
      return lines
    }
    const OPS =
      'draw draw move delete close close closePane add undo undo undo redo mode mode reload workspace diverge import collide empty rename rename remote remote remote deliver failRead trial trial trial switch'
    // 名字：正式名按工作区记；试穿里本地改过的另记，接受时它成为正式名。
    const names = new Map(workspaces().map((item) => [item.id, item.name]))
    let localName: string | null = null
    for (let step = 0; step < steps; step++) {
      const op = pick(OPS.split(' '))
      const trying = controller.store.state.trial?.workspaceId
      const droppedBefore = dropped
      // 开试穿、接受、还原之前，别的窗口写的都已经收到。
      if (op === 'trial') receive()
      const before = lists()
      let formal: Map<string, readonly Drawing[]> | null = null
      const moved = new Set<string>()
      let accepted = false
      // 另一窗这一步开关了同步：和 mode 一样，会换坐标。
      let switched = false
      const draw = (id: string, symbol: string, drawings: Drawing[]) => {
        const now = workspaces().find((item) => item.id === chart?.workspace.id)
        const inside = now?.drawingSync === 'global' && now.id === trial?.workspaceId
        const had = sharedDrawings(workspaces(), id, symbol) ?? []
        const done = controller.panelAction(id, { type: 'drawings', symbol, drawings }).ok
        if (done && inside) {
          for (const item of had)
            if (!drawings.some((next) => next.id === item.id)) inSync.set(`${symbol} ${item.id}`, null)
          for (const item of drawings)
            if (had.find((old) => old.id === item.id)?.points[0].price !== item.points[0].price)
              inSync.set(`${symbol} ${item.id}`, item.points[0].price)
        }
        return done
      }
      // 试穿里开了全局同步：甲开之前有、开始时没共用的线算新增（同一 id 以排在前面的图为准）。
      const changeMode = (apply: () => void) => {
        const tried = () => workspaces().find((item) => item.id === trial?.workspaceId)
        const was = tried()?.drawingSync
        const charts = tried()?.layout.panes.flatMap((pane) => pane.widgets) ?? []
        const own = structuredClone(charts.map((widget) => widget.drawings ?? {}))
        apply()
        if (!trial || was === 'global' || tried()?.drawingSync !== 'global') return
        const seen = new Set<string>()
        for (const drawings of own)
          for (const [symbol, list] of Object.entries(drawings))
            for (const item of list) {
              const key = `${symbol} ${item.id}`
              if (seen.has(key) || sharedAtTrial.has(item.id)) continue
              seen.add(key)
              inSync.set(key, item.points[0].price)
            }
      }
      const target = pick([workspaceId, other])
      const all = chartsOf()
      const chart = all.length ? pick(all) : null
      const trial = controller.store.state.trial
      // 试穿时人只在试穿的那个工作区里操作；改同步方式不在这里测。切走、重开会结束试穿。
      if (trial) {
        if (['collide', 'import'].includes(op)) continue
        // 试穿里只恢复删掉的工作区（「我的」里撤销删除），不删。
        if (op === 'workspace' && !saved) continue
        const inTrial = ['draw', 'move', 'delete', 'diverge', 'mode']
        if (inTrial.includes(op) && chart?.workspace.id !== trial.workspaceId) continue
        if (['add', 'undo', 'redo'].includes(op) && target !== trial.workspaceId) continue
      }
      // 存档事件还没到时，这边只在自己开着的工作区里操作（别的工作区归别的窗口，锁不让改）。
      if (pending) {
        const active = controller.store.state.workspace.activeWorkspaceId
        if (!['draw', 'move', 'delete', 'close', 'closePane', 'add', 'undo', 'redo', 'trial', 'deliver'].includes(op))
          continue
        if (['draw', 'move', 'delete', 'close', 'closePane'].includes(op) && chart?.workspace.id !== active) continue
        if (['add', 'undo', 'redo'].includes(op) && target !== active) continue
      }
      const modes0 = new Map(workspaces().map((item) => [item.id, item.drawingSync]))
      trail.push(`${op} ${chart?.widget.id ?? ''} ${target}`)
      if (['draw', 'move', 'delete', 'diverge'].includes(op) && chart) {
        const symbol = pick([one, two])
        // diverge：先关掉它的同步，让它单独改一条别的图也有的线。
        if (op === 'diverge') controller.panelAction(chart.widget.id, { type: 'drawingSync', mode: 'off' })
        const base = sharedDrawings(workspaces(), chart.widget.id, symbol) ?? []
        const victim = base.length ? pick(base).id : null
        if (op === 'draw') draw(chart.widget.id, symbol, [...base, at(`dw_${++next}`, 10)])
        else if (victim && op === 'delete') {
          const rest = base.filter((item) => item.id !== victim)
          if (draw(chart.widget.id, symbol, rest)) deleted.add(victim)
        } else if (victim) {
          const price = 100 + ++next
          const changed = base.map((item) => (item.id === victim ? at(victim, price) : item))
          if (draw(chart.widget.id, symbol, changed)) moved.add(victim)
        }
      } else if (op === 'collide' && chart) {
        // 超限：两张图各存一条很大的线，关掉一张、开同步、撤销，两份合不下。
        const fatten = (id: string) => {
          const base = sharedDrawings(workspaces(), id, one) ?? []
          draw(id, one, [...base, { ...at(`dw_${++next}`, 10), name: 'x'.repeat(160_000) } as Drawing])
        }
        const id = chart.workspace.id
        controller.panelAction(chart.widget.id, { type: 'drawingSync', mode: 'off' })
        fatten(chart.widget.id)
        controller.closeWidgetTab(id, chart.pane.id, chart.index)
        const rest = chartsOf().find(({ workspace }) => workspace.id === id)
        if (rest) {
          fatten(rest.widget.id)
          controller.panelAction(rest.widget.id, { type: 'drawingSync', mode: pick(['layout', 'global']) })
        }
        expect(controller.undoLayout(id).ok, trail.join('\n')).toBe(true)
      } else if (op === 'close' && chart) controller.closeWidgetTab(chart.workspace.id, chart.pane.id, chart.index)
      else if (op === 'closePane' && chart) controller.closePane(chart.workspace.id, chart.pane.id)
      else if (op === 'add') add(target)
      else if (op === 'undo' || op === 'redo') {
        // 恢复和导入任何时候都不该失败。
        const left = controller.store.state.layoutHistory[target]?.[op] ?? 0
        const done = op === 'undo' ? controller.undoLayout(target) : controller.redoLayout(target)
        expect(done.ok, trail.join('\n')).toBe(left > 0)
      } else if (op === 'trial') {
        const id = controller.store.state.workspace.activeWorkspaceId
        if (!trial) {
          atTrial = new Map(known)
          drawnAtTrial = lists()
          toggledThere = false
          restoredThere = false
          deletedAtTrial = new Set(deleted)
          // 试穿开始时甲已经全局共用的线。
          const tried = chartsOf().filter(({ workspace }) => workspace.id === id && workspace.drawingSync === 'global')
          sharedAtTrial = new Set(
            tried.flatMap(({ widget }) =>
              Object.values(widget.drawings ?? {}).flatMap((list) => list.map((d) => d.id)),
            ),
          )
          inSync = new Map()
          clearedThere = new Set()
          globalAtTrial = tried.length > 0
          const inside = chartsOf().filter(({ workspace }) => workspace.id === id)
          controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId: id }, () => {
            if (inside.length && random(3)) {
              const victim = pick(inside)
              if (random(2)) controller.closePane(id, victim.pane.id)
              else controller.closeWidgetTab(id, victim.pane.id, victim.index)
            } else add(id)
            return { ok: true }
          })
        } else if (random(3)) controller.revertTrial()
        else {
          // 开始时就全局同步的，甲在正式布局（存档里那份）上重放；试穿里才开的从空开始。
          const saved = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!) as {
            workspaces: ReturnType<typeof workspaces>
          }
          formal = globalAtTrial ? linesIn((w) => w.id === trial.workspaceId, saved.workspaces) : new Map()
          accepted = controller.acceptTrial().ok
        }
      } else if (op === 'remote') {
        // 只在另一个窗口开着乙、全局同步只涉及这两个工作区时做（别的没开着的工作区本来就要等下次打开）。
        const active = controller.store.state.workspace.activeWorkspaceId
        const global = workspaces()
          .filter((item) => item.drawingSync === 'global')
          .map((item) => item.id)
        const theirs = chartsOf().filter(({ workspace }) => workspace.id === other)
        // 乙可以中途才开同步：它没开着也做。
        if (active !== other && theirs.length && global.every((id) => id === active || id === other)) {
          const posted: unknown[] = []
          const channel = {
            postMessage: (message: unknown) => void posted.push(structuredClone(message)),
            onmessage: null,
            close: () => {},
          }
          const second = withServiceConnections(
            createConsoleController(storage, undefined, undefined, { bridge: createLinkBridge(channel) }),
          )
          second.activateWorkspace(other)
          const symbol = pick([one, two])
          const id = theirs[0].widget.id
          const had = sharedDrawings(second.store.state.workspace.workspaces, id, symbol) ?? []
          const kind = global.includes(other) ? pick(['add', 'add', 'clear', 'off']) : pick(['join', 'add', 'clear'])
          if (kind === 'join' || kind === 'off') {
            second.panelAction(id, { type: 'drawingSync', mode: kind === 'join' ? 'global' : 'off' })
            switched = true
            toggledThere = true
          } else if (kind === 'clear') {
            if (second.panelAction(id, { type: 'drawings', symbol, drawings: [] }).ok)
              for (const item of had) {
                deleted.add(item.id)
                clearedThere.add(item.id)
                theirLines.delete(item.id)
              }
          } else {
            remote.add(`dw_${++next}`)
            second.panelAction(id, { type: 'drawings', symbol, drawings: [...had, at(`dw_${next}`, 10)] })
            theirLines.set(`dw_${next}`, id)
          }
          second.dispose()
          const message = () => posted.forEach((data) => (incoming as (event: { data: unknown }) => void)({ data }))
          // 两种到达顺序；有时只到广播，存档事件留到以后（中间这边照常操作）。
          // 开关同步只写在存档里，广播带不过来：这种改动存档事件当场到。
          let order = random(kind === 'join' || kind === 'off' ? 2 : 4)
          const tried = chartsOf().find(({ workspace }) => workspace.id === trial?.workspaceId)
          if (order === 3 && !tried) order = 2
          if (order === 3) {
            // 甲的开同步插在广播与存档两次投递之间。
            message()
            changeMode(() => controller.panelAction(tried!.widget.id, { type: 'drawingSync', mode: 'global' }))
            receive()
            switched = true
          } else if (order === 0) [receive, message].forEach((deliver) => deliver())
          else if (order === 1) [message, receive].forEach((deliver) => deliver())
          else {
            message()
            pending = true
          }
        }
      } else if (op === 'deliver') receive()
      else if (op === 'empty' && !trial) {
        // 试穿开始前一张图也没有的工作区。
        for (;;) {
          const left = chartsOf().find(({ workspace }) => workspace.id === target)
          if (!left || !controller.closeWidgetTab(target, left.pane.id, left.index)) break
        }
      } else if (op === 'rename') {
        const id = trial?.workspaceId ?? target
        // 只从三个里挑：能撞上同一个名字。
        const name = `名${random(3)}`
        if (random(2)) {
          const named = () => {
            const found = workspaces().find((item) => item.id === id)
            return JSON.stringify([found?.name, found?.autoName])
          }
          const was = named()
          controller.renameWorkspaceTab(id, name)
          if (named() !== was) {
            if (trial) localName = name
            else names.set(id, name)
          }
        } else {
          // 另一个窗口改名，存档当场到这边。
          receive()
          const archive = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!) as WorkspaceState
          const found = archive.workspaces.find((item) => item.id === id)
          if (found) {
            found.name = name
            delete found.autoName
            storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(archive))
            controller.receiveArchive(storage.getItem(WORKSPACE_STORAGE_KEY))
            names.set(id, name)
          }
        }
      } else if (op === 'failRead') {
        if (trial) {
          const read = storage.getItem
          const before = read(WORKSPACE_STORAGE_KEY)
          storage.getItem = (key: string) => {
            if (key === WORKSPACE_STORAGE_KEY) throw new Error('readFailed')
            return read(key)
          }
          expect(controller.acceptTrial().ok, trail.join('\n')).toBe(false)
          storage.getItem = read
          expect(controller.store.state.trial).not.toBeNull()
          expect(read(WORKSPACE_STORAGE_KEY), trail.join('\n')).toBe(before)
        }
      } else if (op === 'switch') controller.activateWorkspace(target)
      else if (op === 'mode') changeMode(setMode)
      else if (op === 'reload') {
        controller.dispose()
        controller = open()
        if (trial) for (const [id, drawings] of atTrial) known.set(id, drawings)
      } else if (op === 'import') {
        const source = saved?.workspace ?? workspaces().find((item) => item.id === pick([workspaceId, other]))
        if (source) {
          const id = `imp-${++imported}`
          expect(controller.importWorkspaceTab(id, structuredClone(source)), trail.join('\n')).toBe(id)
          if (imported > 1) controller.removeWorkspace(`imp-${imported - 1}`)
        }
      } else if (op === 'workspace') {
        if (saved) {
          expect(controller.restoreWorkspace(saved.workspace, saved.index), trail.join('\n')).toBe(true)
          saved = null
          if (trial) restoredThere = true
        } else {
          const index = workspaces().findIndex((item) => item.id === other)
          const workspace = structuredClone(workspaces()[index])
          if (workspace && controller.removeWorkspace(other) !== null) saved = { workspace, index }
        }
      }

      if (trying && !controller.store.state.trial) {
        if (accepted && localName) names.set(trying, localName)
        localName = null
      }
      for (const item of workspaces()) {
        const tried = controller.store.state.trial?.workspaceId === item.id
        if (!names.has(item.id)) names.set(item.id, item.name)
        expect(item.name, `seed ${seed} step ${step}\n${trail.join('\n')}`).toBe(
          (tried && localName) || names.get(item.id),
        )
      }
      if (limit) {
        // 试穿中的工作区还隔离着。
        const held = controller.store.state.trial?.workspaceId
        const global = chartsOf().filter(({ workspace }) => workspace.drawingSync === 'global' && workspace.id !== held)
        if (op === 'reload' || accepted) pending = false
        for (const symbol of [one, two]) {
          const sets = global.map(({ widget }) => (widget.drawings?.[symbol] ?? []).map((d) => d.id).sort())
          for (const ids of pending ? [] : sets)
            expect(ids, `seed ${seed} step ${step}\n${trail.join('\n')}`).toEqual(sets[0])
        }
        // 人关掉的图上的线不算丢。接受时试穿区的图一张也不豁免；还原时它们退回正式布局，改由下面的正式布局算。
        const after = lists()
        const ended = trial !== null && !controller.store.state.trial
        const rewritten = new Set(
          ended && !accepted ? panesOf(trial.workspaceId).flatMap((p) => p.widgets.map((w) => w.id)) : [],
        )
        {
          const survivors = (from: Iterable<Record<string, readonly Drawing[]>>) =>
            new Set(
              [...from].flatMap((drawings) =>
                [one, two].flatMap((s) => (drawings[s] ?? []).map((d) => `${s} ${d.id}`)),
              ),
            )
          const had = survivors(
            [...before].filter(([id]) => after.has(id) && !rewritten.has(id)).map(([, drawings]) => drawings),
          )
          const now = survivors(after.values())
          for (const key of had) {
            const id = key.slice(key.indexOf(' ') + 1)
            if (deleted.has(id) || (accepted && inSync.get(key) === null)) continue
            expect(now, `seed ${seed} step ${step}\n${trail.join('\n')}`).toContain(key)
          }
        }
        continue
      }
      // 重开、接受都会读最新的存档。
      if (op === 'reload' || accepted) pending = false
      // 删掉重建工作区拿回的是旧副本，之前记的不算。
      if (op === 'workspace') theirLines.clear()
      // 直接解析存档（每步开一个控制器太占内存）。
      const stored = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!) as ReturnType<typeof emptyWorkspaceState>
      const storedCharts = new Map(
        stored.workspaces.flatMap((item) =>
          item.layout.panes.flatMap((pane) => pane.widgets.map((widget) => [widget.id, widget] as const)),
        ),
      )
      // 已知、与试穿无关：另一窗的存档事件还没到，这边撤销重做对齐全局范围，会用旧副本盖掉它刚画的线。
      if (pending && (op === 'undo' || op === 'redo')) theirLines.clear()
      for (const [line, chartId] of theirLines) {
        const widget = storedCharts.get(chartId)
        if (!widget) theirLines.delete(line)
        else if (!deleted.has(line))
          expect(
            [one, two].flatMap((symbol) => widget.drawings?.[symbol] ?? []).map((d) => d.id),
            `seed ${seed} step ${step}\n${trail.join('\n')}`,
          ).toContain(line)
      }
      const after = lists()
      const why = `seed ${seed} step ${step}\n${trail.join('\n')}`
      // 试穿被还原或切走：试穿里拿到的东西不算数，回到试穿前记下的。
      const reverted = trial !== null && !controller.store.state.trial && !(op === 'trial' && accepted)
      if (reverted) {
        known.clear()
        for (const [id, drawings] of atTrial) known.set(id, drawings)
        // 另一窗在试穿里删的是正式改动，还原不带回来。
        deleted = new Set([...deletedAtTrial, ...clearedThere])
      }
      // 只是还原试穿（手动、切走、重开）：每张图的线和坐标跟试穿前一模一样。
      // 试穿里另一窗开关过同步的不比：那是正式改动，会换坐标。全局同步的图可以多出对齐补进来的线。
      if (reverted && !toggledThere && ['trial', 'switch', 'reload'].includes(op)) {
        const shape = (drawings: Record<string, readonly Drawing[]>) =>
          [one, two].map((symbol) =>
            (drawings[symbol] ?? [])
              .filter((d) => !remote.has(d.id) && !clearedThere.has(d.id))
              .map((d) => (restoredThere ? d.id : `${d.id}@${d.points[0].price}`))
              .sort(),
          )
        for (const [id, drawings] of after)
          if (drawnAtTrial.has(id)) {
            const now = shape(drawings)
            const was = shape(drawnAtTrial.get(id)!)
            const global = chartsOf().find(({ widget }) => widget.id === id)!.workspace.drawingSync === 'global'
            if (global) was.forEach((lines, index) => expect(now[index], why).toEqual(expect.arrayContaining(lines)))
            else expect(now, why).toEqual(was)
          }
      }
      // 接受或还原之后：全局图的线 id 一样多；没被步骤删掉的一条不少；从任意一张接着画一条、重开，还是一条不少。
      const global = chartsOf().filter(({ workspace }) => workspace.drawingSync === 'global')
      // 放不下的那次按设计关掉同步、步骤只留在试穿的图上，不在这里核对。
      const ended = accepted || (reverted && ['trial', 'switch', 'reload'].includes(op))
      if (ended && global.length && dropped === droppedBefore) {
        const ids = (drawings: Record<string, readonly Drawing[]> | undefined, symbol: string) =>
          (drawings?.[symbol] ?? []).map((d) => d.id).sort()
        for (const symbol of [one, two]) {
          const ops = accepted
            ? [...inSync]
                .filter(([key]) => key.startsWith(`${symbol} `))
                .map(([key, price]) => [key.slice(symbol.length + 1), price] as const)
            : []
          const deletedByOps = new Set(ops.filter(([, price]) => price === null).map(([id]) => id))
          // 之前就在的：接受时是眼下各全局图（含试穿区）上的线；还原时是别处全局图的线，加甲的正式布局。
          const had = new Set([
            ...global
              .filter(({ workspace }) => accepted || workspace.id !== trial?.workspaceId)
              .flatMap(({ widget }) => ids(before.get(widget.id), symbol)),
            ...(accepted ? [] : (formal?.get(symbol) ?? []).map((d) => d.id)),
          ])
          // 明确删掉的不算丢：步骤删的，和试穿期间另一个窗口删的。
          for (const id of [...deletedByOps, ...(accepted ? clearedThere : [])]) had.delete(id)
          for (const { widget } of global) {
            expect(ids(widget.drawings, symbol), why).toEqual(ids(global[0].widget.drawings, symbol))
            expect(ids(widget.drawings, symbol), why).toEqual(expect.arrayContaining([...had]))
            for (const [id, price] of ops)
              expect(widget.drawings?.[symbol]?.find((d) => d.id === id)?.points[0].price ?? null, why).toBe(price)
          }
          const lists = global.map(({ widget }) => prices(widget.drawings?.[symbol]))
          for (const line of lists.flat())
            if (!lists.every((list) => list.includes(line))) forked.add(`${symbol} ${line.split('@')[0]}`)
        }
        // 甲的图按正式布局重写过：试穿里见过的不再算数。
        if (accepted)
          for (const { workspace, widget } of global) if (workspace.id === trial!.workspaceId) known.delete(widget.id)
        const copy = memory()
        copy.setItem(WORKSPACE_STORAGE_KEY, storage.getItem(WORKSPACE_STORAGE_KEY)!)
        const appender = withServiceConnections(createConsoleController(copy))
        const from = global[step % global.length]
        appender.activateWorkspace(from.workspace.id)
        const had = sharedDrawings(appender.store.state.workspace.workspaces, from.widget.id, one) ?? []
        const done = appender.panelAction(from.widget.id, {
          type: 'drawings',
          symbol: one,
          drawings: [...had, at('appended', 1)],
        })
        appender.dispose()
        if (done.ok) {
          const want = [...(from.widget.drawings?.[one] ?? []), at('appended', 1)].map((d) => d.id).sort()
          const reopened = JSON.parse(copy.getItem(WORKSPACE_STORAGE_KEY)!) as {
            workspaces: ReturnType<typeof workspaces>
          }
          for (const workspace of reopened.workspaces.filter((w) => w.drawingSync === 'global'))
            for (const widget of workspace.layout.panes.flatMap((pane) => pane.widgets))
              if (global.some((chart) => chart.widget.id === widget.id))
                expect(ids(widget.drawings, one), why).toEqual(want)
        }
      }
      // 没被导入、恢复到的工作区，同步开关不变。collide 自己改开关，mode 就是改开关。
      if (['undo', 'redo', 'import', 'workspace', 'switch', 'trial'].includes(op))
        for (const item of workspaces()) {
          if (!modes0.has(item.id)) continue
          if ((op === 'undo' || op === 'redo') && item.id === target) continue
          if (reverted && item.id === trial!.workspaceId) continue
          if (dropped !== droppedBefore && item.id === trial?.workspaceId) continue
          expect(item.drawingSync, why).toBe(modes0.get(item.id))
        }
      for (const [id, drawings] of after) {
        // (a) 这张图上次在场时有、没人删过的线还在。
        for (const [symbol, list] of Object.entries(known.get(id) ?? {}))
          for (const item of list) {
            if (deleted.has(item.id)) continue
            expect(
              drawings[symbol]?.map((d) => d.id),
              why,
            ).toContain(item.id)
          }
        // (b) 一直在场的图，坐标只在移动它时变。开同步要在两份里挑一份，不算。
        if (op === 'mode' || op === 'collide' || switched || reverted || accepted) continue
        for (const [symbol, list] of Object.entries(before.get(id) ?? {}))
          for (const item of list) {
            if (moved.has(item.id)) continue
            // 结算后各留各坐标的线，之后整份写入（画图）或导入、恢复对齐时要挑一份。
            if (['draw', 'move', 'delete', 'remote', 'deliver', 'import', 'workspace'].includes(op))
              if (forked.has(`${symbol} ${item.id}`)) continue
            const now = drawings[symbol]?.find((d) => d.id === item.id)
            if (now) expect(now.points, why).toEqual(item.points)
          }
      }
      for (const [id, drawings] of after) known.set(id, drawings)
      // (c) 同步范围里的图列表相同。
      const synced = chartsOf().filter(({ workspace }) => (workspace.drawingSync ?? 'off') !== 'off')
      const scopes = new Map<string, typeof synced>()
      for (const member of synced) {
        // 试穿中的工作区还没同步出去，自成一组。
        const inTrial = member.workspace.id === controller.store.state.trial?.workspaceId
        const key = member.workspace.drawingSync === 'global' && !inTrial ? '*' : member.workspace.id
        scopes.set(key, [...(scopes.get(key) ?? []), member])
      }
      for (const members of pending ? [] : scopes.values()) {
        const canonical = members.map(({ widget }) =>
          [one, two].map((symbol) =>
            (widget.drawings?.[symbol] ?? [])
              .map((d) => (forked.has(`${symbol} ${d.id}`) ? d.id : `${d.id}@${d.points[0].price}`))
              .sort(),
          ),
        )
        for (const each of canonical) expect(each, why).toEqual(canonical[0])
      }
    }
    controller.dispose()
    return dropped
  }
})

describe('图表选价只写入指定票据的草稿', () => {
  const instrument = 'SIM1USDT-PERP.SIM'
  const spot = 'SIM1USDT.SIM'
  async function desk(group?: 'A') {
    const { controller, workspaceId } = setup()
    await controller.ledger.ready
    const apply = controller.ledger.claimAdapter('ticket-test')
    const paper = apply({ type: 'account.create', name: '模拟', currency: 'USDT', source: 'paper' })
    if (!paper.ok || !paper.id) throw Error('建账失败')
    vi.spyOn(controller.execution, 'tradable').mockReturnValue(true)
    controller.setTradeAccount(paper.id)
    controller.setWorkspaceLayout(workspaceId, {
      layout: {
        split: 'row',
        children: [
          { panels: [{ kind: 'chart', group, symbol: instrument }] },
          {
            panels: [
              { kind: 'orderTicket', group: 'B', symbol: instrument },
              { kind: 'orderTicket', group, symbol: instrument },
            ],
          },
        ],
      },
    })
    const layout = () => controller.activeWorkspace().layout
    const [chart, other, ticket] = layout().panes.flatMap((pane) => pane.widgets)
    const quote = { accountId: paper.id, instrument, price: '95.25', group: group ?? null }
    return { controller, workspaceId, layout, chart, other, ticket, quote }
  }

  it('显现同组的下单页签，退出图表最大化，同品种 B 组不收到价格', async () => {
    const { controller, workspaceId, layout, chart, other, ticket, quote } = await desk('A')
    const receive = vi.fn()
    controller.ticketPrices.subscribe(other.id, receive)
    controller.maximizePane(workspaceId, 'p1')
    expect(controller.openOrderTicket(chart.id, quote)).toEqual({ ok: true, id: ticket.id })
    expect(layout()).toMatchObject({ focusedPaneId: 'p2', maximizedPaneId: null })
    expect(layout().panes[1].activeWidgetIndex).toBe(1)
    expect(layout().panes[1].widgets[0]).toEqual(other)
    expect(receive).not.toHaveBeenCalled()
    controller.ticketPrices.subscribe(ticket.id, receive)
    expect(receive).toHaveBeenCalledExactlyOnceWith(quote)
  })

  it('未联动时只带价，不自动编组，不拿同名现货票据接永续价格', async () => {
    const { controller, layout, chart, ticket, quote } = await desk()
    controller.panelAction(ticket.id, { type: 'symbol', symbol: spot })
    const result = controller.openOrderTicket(chart.id, quote)
    if (!result.ok) throw Error(result.message)
    const widgets = layout().panes.flatMap((pane) => pane.widgets)
    expect(widgets.find((w) => w.id === ticket.id)?.symbol).toBe(spot)
    expect(widgets.find((w) => w.id === chart.id)).toEqual(chart)
    expect(widgets.find((w) => w.id === result.id)).toMatchObject({
      kind: 'orderTicket',
      group: null,
      symbol: instrument,
    })
    expect(controller.openOrderTicket(chart.id, quote)).toEqual(result)
  })

  it('已打开空白票据时，仍优先复用同品种的独立票据', async () => {
    const { controller, layout, chart, other, ticket, quote } = await desk()
    controller.panelAction(other.id, { type: 'group', group: null })
    controller.panelAction(other.id, { type: 'symbol', symbol: null })
    expect(controller.openOrderTicket(chart.id, quote)).toEqual({ ok: true, id: ticket.id })
    expect(layout().panes[1].widgets[0].symbol).toBeNull()
  })

  it('打开菜单后图表改组，旧价格不能落到新组的同品种票据', async () => {
    const { controller, layout, chart, quote } = await desk('A')
    controller.panelAction(chart.id, { type: 'group', group: 'B' })
    const before = layout()
    expect(controller.openOrderTicket(chart.id, quote).ok).toBe(false)
    expect(layout()).toBe(before)
  })

  it('打开菜单后切换账户或同名现货，拒绝旧价格并保留用户选择', async () => {
    const { controller, layout, chart, quote } = await desk('A')
    const apply = controller.ledger.claimAdapter('second-account')
    const paper = apply({ type: 'account.create', name: '模拟二', currency: 'USDT', source: 'paper' })
    if (!paper.ok || !paper.id) throw Error('建账失败')
    controller.setTradeAccount(paper.id)
    expect(controller.openOrderTicket(chart.id, quote).ok).toBe(false)
    expect(controller.store.state.prefs.tradeAccount).toBe(paper.id)
    controller.setTradeAccount(quote.accountId)
    controller.panelAction(chart.id, { type: 'symbol', symbol: spot })
    expect(controller.openOrderTicket(chart.id, quote).ok).toBe(false)
    expect(layout().panes[1].widgets[1].symbol).toBe(spot)
  })

  it.each(['账户', '品种', '联动组'])('等待票据挂载时切换%s又切回，旧价格也作废', async (field) => {
    const { controller, chart, ticket, quote } = await desk('A')
    expect(controller.openOrderTicket(chart.id, quote).ok).toBe(true)
    if (field === '账户') {
      controller.setTradeAccount('other')
      controller.setTradeAccount(quote.accountId)
    } else if (field === '品种') {
      controller.panelAction(chart.id, { type: 'symbol', symbol: spot })
      controller.panelAction(chart.id, { type: 'symbol', symbol: instrument })
    } else {
      controller.panelAction(ticket.id, { type: 'group', group: null })
      controller.panelAction(ticket.id, { type: 'group', group: 'A' })
    }
    const receive = vi.fn()
    controller.ticketPrices.subscribe(ticket.id, receive)
    expect(receive).not.toHaveBeenCalled()
    expect(controller.openOrderTicket(chart.id, quote).ok).toBe(true)
    expect(receive).toHaveBeenCalledExactlyOnceWith(quote)
  })
})

describe('控制台状态', () => {
  it('交易栏逐工作区记忆，重置只影响本栏，不重建原有分格', () => {
    const { storage, controller, workspaceId } = setup()
    const other = controller.createWorkspace('ws-other')!
    const before = controller.store.state.workspace
    controller.setTradeBar(workspaceId, ['top', 'localRange'])
    controller.setTradeBar(other, ['hideClock'])
    expect(controller.store.state.workspace).toBe(before)
    const reopened = createConsoleController(storage)
    expect(reopened.store.state.prefs.tradeBars?.[workspaceId]).toEqual(['top', 'localRange'])
    reopened.setTradeBar(workspaceId, [])
    expect(reopened.store.state.prefs.tradeBars).toEqual({ [other]: ['hideClock'] })
  })

  it('按规格搭工作区带了名字：自动名的工作区改成这个名字，界面上显示的也是它', () => {
    const { controller, workspaceId } = setup()
    const before = controller.store.state.workspace.workspaces.find((item) => item.id === workspaceId)!
    expect(before.autoName).toBeDefined()
    const result = controller.setWorkspaceLayout(workspaceId, {
      name: '复盘台',
      layout: { panels: [{ kind: 'watchlist', group: 'A' }] },
    })
    expect(result).toMatchObject({ ok: true })
    const after = controller.store.state.workspace.workspaces.find((item) => item.id === workspaceId)!
    expect(after.autoName).toBeUndefined()
    expect(displayName(after)).toBe('复盘台')
    // 没给名字的，自动名照旧。
    const { controller: other, workspaceId: otherId } = setup()
    other.setWorkspaceLayout(otherId, { layout: { panels: [{ kind: 'watchlist', group: 'A' }] } })
    expect(other.store.state.workspace.workspaces.find((item) => item.id === otherId)!.autoName).toBeDefined()
  })

  it('三份长策略改参后刷新，图层与改前参数共用库中原文', async () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const sources = ['A', 'B', 'C'].map((name) => `strategy("${name}")\nx=input.int(1,"x")\n//${name.repeat(28000)}`)
    const ids: string[] = []
    for (const [i, script] of sources.entries()) {
      const saved = await controller.scriptLibraryAction({ type: 'create', language: 'pine', name: String(i), script })
      if (!saved.ok) throw new Error(saved.message)
      const added = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', scriptId: saved.id, script })
      if (!added.ok) throw new Error(added.message)
      ids.push(added.id!)
    }
    expect(controller.panelAction(chart, { type: 'layer', id: ids[0], params: { x: 2 } }).ok).toBe(true)
    const reopened = createConsoleController(storage)
    expect(reopened.store.state.archiveStatus).toBe('saved')
    const layers = reopened.activeWorkspace().layout.panes[0].widgets[0].config.layers
    expect(layers.map((item) => item.script)).toEqual(sources)
    expect(layers[0].params).toEqual({ x: 2 })
    expect(layers[0].before?.script).toBe(sources[0])
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).not.toContain('A'.repeat(100))
    const target = setup()
    expect(target.controller.importWorkspaceTab('ws-copy', reopened.activeWorkspace())).toBe('ws-copy')
    const copy = createConsoleController(target.storage).store.state.workspace.workspaces.find(
      (item) => item.id === 'ws-copy',
    )!
    expect(copy.layout.panes[0].widgets[0].config.layers).toEqual(layers)
    const exported = decodeWorkspaceState(serializeWorkspaceState(reopened.store.state.workspace))!
    expect(exported.workspaces[0].layout.panes[0].widgets[0].config.layers).toEqual(layers)
    const file = reopened.store.state.prefs.scripts[0]
    expect(
      (await reopened.scriptLibraryAction({ type: 'edit', id: file.id, previous: file.script, script: 'draft' })).ok,
    ).toBe(true)
    const restored = createConsoleController(storage)
    expect(restored.store.state.prefs.scripts[0].script).toBe('draft')
    expect(restored.activeWorkspace().layout.panes[0].widgets[0].config.layers[0].script).toBe(sources[0])
    const broken = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    broken.workspaces[0].layout.panes[0].widgets[0].config.layers[0].scriptVersion = 'missing'
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(broken))
    const healthy = createConsoleController(storage).activeWorkspace().layout.panes[0].widgets[0].config.layers
    expect(healthy.map((layer) => layer.script)).toEqual(sources.slice(1))
  })

  it.each([SCRIPT_STORAGE_KEY, WORKSPACE_STORAGE_KEY, null])(
    '改仓位两边一起保存，拒写 %s 时两边都不变',
    async (reject) => {
      const { storage, controller, workspaceId } = setup()
      const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
      const previous = 'strategy("A")'
      const script = 'strategy("A", default_qty_type = strategy.percent_of_equity, default_qty_value = 50)'
      const file = await controller.scriptLibraryAction({
        type: 'create',
        name: 'A',
        language: 'pine',
        script: previous,
      })
      if (!file.ok || !file.id) throw Error('create')
      const layer = controller.panelAction(chart, {
        type: 'addLayer',
        ref: 'pine',
        scriptId: file.id,
        script: previous,
      })
      if (!layer.ok || !layer.id) throw Error('add')
      const pair = (app: typeof controller) => [
        app.store.state.prefs.scripts[0].script,
        app.activeWorkspace().layout.panes[0].widgets[0].config.layers[0].script,
      ]
      const write = storage.setItem
      let middle: (string | undefined)[] | undefined
      storage.setItem = (key, value) => {
        if (key === WORKSPACE_STORAGE_KEY) {
          const copy = memory()
          for (const [k, v] of storage.data) copy.setItem(k, v)
          middle = pair(createConsoleController(copy))
        }
        if (key === reject) throw Error('quota')
        write(key, value)
      }
      const widget = controller.activeWorkspace().layout.panes[0].widgets[0]
      const before = storage.getItem(WORKSPACE_STORAGE_KEY)!
      const result = await controller.saveStrategyLayer(widget, layer.id, script, () => true)
      const reopened = createConsoleController(storage)
      const expected = reject ? previous : script
      expect(pair(reopened)).toEqual([expected, expected])
      expect(pair(controller)).toEqual([expected, expected])
      expect(result.ok).toBe(!reject)
      if (reject !== SCRIPT_STORAGE_KEY) expect(middle).toEqual([previous, previous])
      if (!reject) {
        expect(reopened.activeWorkspace().layout.panes[0].widgets[0].config.layers[0].before?.script).toBe(previous)
        expect(controller.panelAction(chart, { type: 'undo' }).ok).toBe(true)
        expect(pair(createConsoleController(storage))).toEqual([script, previous])
        write(WORKSPACE_STORAGE_KEY, before)
        expect(pair(createConsoleController(storage))).toEqual([script, previous])
      }
    },
  )

  it('脚本已在另一窗口改动，旧报告不能更改仓位或创建副本', async () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const script = 'strategy("O")'
    const file = await controller.scriptLibraryAction({ type: 'create', name: 'O', script, language: 'pine' })
    if (!file.ok || !file.id) throw Error('create')
    const layer = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', scriptId: file.id, script })
    if (!layer.ok || !layer.id) throw Error('add')
    const widget = controller.activeWorkspace().layout.panes[0].widgets[0]
    const other = createConsoleController(storage)
    await other.scriptLibraryAction({ type: 'edit', previous: script, id: file.id, script: 'strategy("A")' })
    expect((await controller.saveStrategyLayer(widget, layer.id, 'strategy("B")', () => true)).ok).toBe(false)
    const reopened = createConsoleController(storage)
    expect(reopened.store.state.prefs.scripts.map((s) => s.script)).toEqual(['strategy("A")'])
    expect(reopened.activeWorkspace().layout.panes[0].widgets[0].config.layers[0].script).toBe(script)
  })

  it('首次运行与另一窗编辑交错，仍可恢复刚运行的版本', async () => {
    const { controller, storage, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const script = 'indicator("原稿")'
    const file = await controller.scriptLibraryAction({ type: 'create', name: 'O', language: 'pine', script })
    if (!file.ok || !file.id) throw Error('create')
    const other = memory()
    for (const [k, v] of storage.data) other.setItem(k, v)
    await createConsoleController(other).scriptLibraryAction({
      type: 'edit',
      id: file.id,
      previous: script,
      script: 'indicator("新稿")',
    })
    const write = storage.setItem
    storage.setItem = (key, value) => {
      if (key === WORKSPACE_STORAGE_KEY) {
        storage.setItem = write
        write(SCRIPT_STORAGE_KEY, other.getItem(SCRIPT_STORAGE_KEY)!)
      }
      write(key, value)
    }
    expect(controller.panelAction(chart, { type: 'addLayer', ref: 'pine', scriptId: file.id, script }).ok).toBe(true)
    const reopened = createConsoleController(storage)
    expect(reopened.store.state.prefs.scripts[0].script).toBe('indicator("新稿")')
    expect(reopened.activeWorkspace().layout.panes[0].widgets[0].config.layers[0]?.script).toBe(script)
  })

  it('未入库的超大独立策略及改参对照按内容去重落盘，重载不丢不坏', () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const bigA = `strategy("A")\n//${'A'.repeat(120_000)}`
    const bigB = `strategy("B")\n//${'B'.repeat(120_000)}`
    const first = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', script: bigA })
    if (!first.ok || !first.id) throw new Error(first.message)
    expect(controller.panelAction(chart, { type: 'addLayer', ref: 'pine', script: bigB }).ok).toBe(true)
    expect(controller.panelAction(chart, { type: 'layer', id: first.id, params: { x: 2 } }).ok).toBe(true)
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY)!
    expect(raw.split('A'.repeat(1000)).length - 1).toBe(120)
    const restored = createConsoleController(storage)
    expect(restored.store.state.archiveStatus).toBe('saved')
    const layers = restored.activeWorkspace().layout.panes[0].widgets[0].config.layers
    expect(layers.map((item) => item.script)).toEqual([bigA, bigB])
    expect(layers[0].before?.script).toBe(bigA)
  })

  it('非脚本配置超过上限时拒绝并保留可恢复的存档', () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const archive = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    const config = archive.workspaces[0].layout.panes[0].widgets[0].config
    config.settings.padding = ''
    config.settings.padding = 'p'.repeat(99_990 - JSON.stringify(config).length)
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(archive))
    const loaded = createConsoleController(storage)
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY)
    expect(loaded.panelAction(chart, { type: 'addLayer', ref: 'rsi' }).ok).toBe(false)
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(raw)
    expect(createConsoleController(storage).store.state.archiveStatus).toBe('saved')
  })

  it('兼容读取旧存档内联超 100k 独立策略与旧版编辑器 source，不丢数据', () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.addWidget(workspaceId, 'p1', 'editor')
    const legacyStrategy = `strategy("Legacy")\n//${'L'.repeat(120_000)}`
    const legacyEditorSource = `indicator("OldEditor")\n//${'E'.repeat(120_000)}`
    const oldArchive = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    oldArchive.workspaces[0].layout.panes[0].widgets[0].config.layers = [
      { id: 'legacy-layer', ref: 'pine', hidden: false, script: legacyStrategy },
    ]
    oldArchive.workspaces[0].layout.panes[0].widgets[1].config.settings.source = legacyEditorSource
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(oldArchive))

    const reopened = createConsoleController(storage)
    expect(reopened.store.state.archiveStatus).toBe('saved')
    const widgets = reopened.activeWorkspace().layout.panes[0].widgets
    expect(widgets[0].config.layers[0].script).toBe(legacyStrategy)
    expect(widgets[1].config.settings.source).toBe(legacyEditorSource)
    expect(reopened.panelAction(chart, { type: 'layer', id: 'legacy-layer', params: { n: 5 } }).ok).toBe(true)
    const afterResave = createConsoleController(storage)
    expect(afterResave.activeWorkspace().layout.panes[0].widgets[0].config.layers[0].script).toBe(legacyStrategy)
    expect(afterResave.activeWorkspace().layout.panes[0].widgets[1].config.settings.source).toBe(legacyEditorSource)
  })

  it('超 100k 脚本指标模板去重落盘、套用成功且脚本修改后保留模板对应版本，兼容旧内联模板', async () => {
    const { storage, controller, workspaceId } = setup()
    const sourceChart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const targetChart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const v1 = `indicator("BigTpl")\n//${'T'.repeat(150_000)}\nplot(close)`
    const v2 = `indicator("BigTplV2")\nplot(open)`
    const created = await controller.scriptLibraryAction({
      type: 'create',
      name: 'BigTpl',
      language: 'pine',
      script: v1,
    })
    if (!created.ok || !created.id) throw new Error('create')
    const added = controller.panelAction(sourceChart, {
      type: 'addLayer',
      ref: 'pine',
      scriptId: created.id,
      script: v1,
    })
    if (!added.ok || !added.id) throw new Error(added.message)
    controller.panelAction(sourceChart, { type: 'layer', id: added.id, params: { len: 9 } })
    expect(controller.panelAction(sourceChart, { type: 'indicatorTemplate', op: 'save', name: '大模板' }).ok).toBe(true)
    expect(storage.getItem(PREFS_STORAGE_KEY)).not.toContain('T'.repeat(100))

    // 修改库内脚本后，模板引用的旧版本通过 scriptPins 保活，重载与套用都不丢。
    expect((await controller.scriptLibraryAction({ type: 'edit', id: created.id, previous: v1, script: v2 })).ok).toBe(
      true,
    )
    const reopened = createConsoleController(storage)
    expect(reopened.store.state.prefs.indicatorTemplates[0].layers[0]).toMatchObject({
      ref: 'pine',
      scriptId: created.id,
      script: v1,
    })
    expect(reopened.panelAction(targetChart, { type: 'indicatorTemplate', op: 'apply', name: '大模板' }).ok).toBe(true)
    expect(reopened.activeWorkspace().layout.panes[0].widgets[1].config.layers[0]).toMatchObject({
      ref: 'pine',
      scriptId: created.id,
      script: v1,
    })

    // 兼容旧内联模板（升级前保存、无 scriptId / scriptVersion）。
    const legacyScript = `indicator("LegacyTpl")\n//${'G'.repeat(110_000)}`
    const prefs = JSON.parse(storage.getItem(PREFS_STORAGE_KEY)!)
    prefs.indicatorTemplates.push({
      name: '旧内联模板',
      layers: [{ ref: 'pine', hidden: false, script: legacyScript }],
    })
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
    const legacyLoaded = createConsoleController(storage)
    expect(
      legacyLoaded.panelAction(targetChart, { type: 'indicatorTemplate', op: 'apply', name: '旧内联模板' }).ok,
    ).toBe(true)
    expect(legacyLoaded.activeWorkspace().layout.panes[0].widgets[1].config.layers[0].script).toBe(legacyScript)
  })

  it('脚本标识损坏时只过滤对应图层，库损坏也不抹掉其他偏好', async () => {
    const { controller, storage, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const script = 'strategy("A")'
    const file = await controller.scriptLibraryAction({ type: 'create', name: 'A', language: 'pine', script })
    if (!file.ok) throw Error(file.message)
    controller.panelAction(chart, { type: 'addLayer', ref: 'pine', script, scriptId: file.id })
    controller.panelAction(chart, { type: 'addLayer', ref: 'pine', script: 'strategy("B")' })
    const archive = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    archive.workspaces[0].layout.panes[0].widgets[0].config.layers[0].scriptId = { toString: null }
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(archive))
    const layers = createConsoleController(storage).activeWorkspace().layout.panes[0].widgets[0].config.layers
    expect(layers.map((l) => l.script)).toEqual(['strategy("B")'])
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ confirmAbove: '5000' }))
    storage.setItem(SCRIPT_STORAGE_KEY, '{}')
    expect(createConsoleController(storage).store.state.prefs.confirmAbove).toBe('5000')
  })

  it('改过源码再删光图层，撤销后刷新仍是删之前在跑的版本', async () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const files: { id: string; script: string }[] = []
    for (const name of ['A', 'B']) {
      const script = `indicator("${name}")\nx=input.int(1,"x")\n//${name.repeat(28000)}`
      const saved = await controller.scriptLibraryAction({ type: 'create', language: 'pine', name, script })
      if (!saved.ok) throw new Error(saved.message)
      const added = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', scriptId: saved.id, script })
      if (!added.ok) throw new Error(added.message)
      controller.panelAction(chart, { type: 'layer', id: added.id!, params: { x: 2 } })
      files.push({ id: saved.id!, script })
    }
    for (const { id, script } of files)
      await controller.scriptLibraryAction({ type: 'edit', id, previous: script, script: `${script}\n//新稿` })
    const layers = controller.activeWorkspace().layout.panes[0].widgets[0].config.layers
    expect(controller.panelAction(chart, { type: 'clearLayers' }).ok).toBe(true)
    await controller.scriptLibraryAction({ type: 'rename', id: files[0].id, name: '改名' })
    expect(controller.panelAction(chart, { type: 'undo' }).ok).toBe(true)
    expect(controller.store.state.archiveStatus).toBe('saved')
    const restored = createConsoleController(storage).activeWorkspace().layout.panes[0].widgets[0].config.layers
    expect(restored).toEqual(layers)
  })

  it('独立的短脚本按实际内联长度读取，面板正好十万字可恢复', () => {
    const { controller, storage, workspaceId } = setup()
    controller.addWidget(workspaceId, 'p1', 'chart')
    const archive = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    const config = archive.workspaces[0].layout.panes[0].widgets[0].config
    config.layers = [{ id: 'layer', ref: 'pine', hidden: false, scriptId: 'outside', script: 'strategy("A")' }]
    config.settings.padding = ''
    config.settings.padding = 'x'.repeat(100000 - JSON.stringify(config).length)
    expect(
      decodeWorkspaceState(JSON.stringify(archive))?.workspaces[0].layout.panes[0].widgets[0].config.layers[0].script,
    ).toBe('strategy("A")')
    config.settings.padding += 'x'
    expect(decodeWorkspaceState(JSON.stringify(archive))).toBeNull()
  })

  it('旧存档一条策略损坏只忽略该层', () => {
    const { storage, controller, workspaceId } = setup()
    controller.addWidget(workspaceId, 'p1', 'chart')
    const old = JSON.parse(storage.getItem(WORKSPACE_STORAGE_KEY)!)
    const good = { id: 'good', hidden: false, ref: 'pine', script: 'strategy("A")' }
    old.workspaces[0].layout.panes[0].widgets[0].config.layers = [good, { ...good, id: 'bad', script: 7 }]
    const state = decodeWorkspaceState(JSON.stringify(old))
    expect(state?.workspaces[0].layout.panes[0].widgets[0].config.layers).toEqual([good])
  })

  it('格子开满放不下报告，仍可添加策略并一次撤销', () => {
    const { controller, workspaceId, storage } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    for (let i = 2; i < MAX_PANES; i++) expect(controller.splitPane(workspaceId, 'p2', 'right')).toBe(true)
    const script = 'strategy("满格")'
    const result = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', script })
    expect(result.ok).toBe(true)
    expect(result.message).toBeTruthy()
    const layout = controller.activeWorkspace().layout
    expect(layout.panes).toHaveLength(MAX_PANES)
    expect(layout.panes.flatMap((pane) => pane.widgets.map((w) => w.kind))).toEqual(['chart'])
    expect(layout.panes[0].widgets[0].config.layers[0].script).toBe(script)
    expect(controller.panelAction(chart, { type: 'undo' }).ok).toBe(true)
    expect(createConsoleController(storage).activeWorkspace().layout.panes[0].widgets[0].config.layers).toEqual([])
  })

  it('新增策略在原图下打开报告，复用同一份。关后调参不弹，再加才打开', () => {
    const { controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const layout = () => controller.activeWorkspace().layout
    const reports = () => layout().panes.flatMap((pane) => pane.widgets.filter((item) => item.kind === 'backtest'))
    const add = (script: typeof MA_CROSS_SCRIPT | typeof TURTLE_SCRIPT) =>
      controller.panelAction(chart, { type: 'addLayer', ref: SCRIPT_REF, script: JSON.stringify(script) })
    const first = add(MA_CROSS_SCRIPT)
    if (!first.ok || !first.id) throw new Error('没有添加策略')
    const pane = layout().panes.find((item) => item.widgets.some((widget) => widget.kind === 'backtest'))!
    const cells = splitCells(layout().tree)
    const ids = splitLeaves(layout().tree)
    const top = cells[ids.indexOf('p1')]
    const bottom = cells[ids.indexOf(pane.id)]
    expect(bottom.x).toBe(top.x)
    expect(bottom.width).toBe(top.width)
    expect(bottom.y).toBeCloseTo(top.y + top.height)
    expect(bottom.height / (top.height + bottom.height)).toBeCloseTo(0.4)
    expect(openMenuPanel(controller, workspaceId, 'p2', 'backtest')).toBe(pane.widgets[0].id)
    expect(reports()).toHaveLength(1)
    controller.closeWidgetTab(workspaceId, pane.id, 0)
    expect(controller.panelAction(chart, { type: 'layer', id: first.id, params: { fast: 4 } }).ok).toBe(true)
    expect(reports()).toHaveLength(0)
    add(TURTLE_SCRIPT)
    expect(reports()).toHaveLength(1)
    expect(splitLeaves(layout().tree)).toEqual(ids)
  })

  it('新建面板、改设置，存档可往返解码', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    expect(controller.panelAction(id, { type: 'set', key: 'timeframe', value: 'H1' })).toEqual({ ok: true })
    expect(controller.panelAction(id, { type: 'set', key: 'timeframe', value: 'X' })).toEqual({
      ok: false,
      message: '时间框架：值不合法',
    })
    const raw = storage.data.get(WORKSPACE_STORAGE_KEY)!
    const decoded = decodeWorkspaceState(raw)!
    expect(decoded.workspaces[0].layout.panes[0].widgets[0].config.settings).toEqual({ timeframe: 'H1' })
    expect(serializeWorkspaceState(decoded)).toBe(raw)
  })

  it('带初始设置新建 / 替换面板（内置分析工具）：设置过面板自己的校验，有一项不合法就不加', () => {
    const { controller, workspaceId } = setup()
    const widgets = () => controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    const id = controller.addWidget(workspaceId, 'p1', 'analysis', { tool: 'watchlist-risk' })!
    expect(widgets().find((widget) => widget.id === id)?.config.settings).toMatchObject({ tool: 'watchlist-risk' })
    expect(controller.addWidget(workspaceId, 'p2', 'analysis', { tool: 'nothing' })).toBeNull()
    expect(widgets()).toHaveLength(1)
    expect(controller.replaceWidget(workspaceId, 'p1', 'analysis', { tool: 'watchlist-scatter' })).toBe(true)
    expect(widgets()[0].config.settings).toMatchObject({ tool: 'watchlist-scatter' })
    expect(controller.replaceWidget(workspaceId, 'p1', 'analysis', { tool: 'nothing' })).toBe(false)
    expect(widgets()[0].config.settings).toMatchObject({ tool: 'watchlist-scatter' })
  })

  it('目录里的工具入口不被默认模板带来的自定义工具与参数盖住（内置工具的入口与扩展工具的入口走同一条设置）', () => {
    const { controller, workspaceId } = setup()
    const widget = (id: string) =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((pane) => pane.widgets)
        .find((item) => item.id === id)!
    const a = controller.addWidget(workspaceId, 'p1', 'analysis')!
    const custom = JSON.stringify({ ...builtInTool('watchlist-risk').definition, title: '我的工具' })
    expect(controller.panelAction(a, { type: 'set', key: 'definition', value: custom })).toEqual({ ok: true })
    expect(controller.panelAction(a, { type: 'set', key: 'params', value: '{"equity":5}' })).toEqual({ ok: true })
    controller.panelAction(a, { type: 'template', op: 'add', name: '我的' })
    controller.panelAction(a, { type: 'template', op: 'default', name: '我的' })
    const entry = { kind: 'analysis', tool: 'watchlist-scatter' } as CatalogItem
    const b = controller.addWidget(workspaceId, 'p2', entry.kind, catalogSettings(entry))!
    const { settings } = widget(b).config
    expect(activeTool(settings.tool, settings.definition).name).toBe(builtInTool('watchlist-scatter').name)
    expect(settings.params ?? '').toBe('')
    expect(controller.replaceWidget(workspaceId, 'p1', entry.kind, catalogSettings(entry))).toBe(true)
    const replaced = controller.activeWorkspace().layout.panes[0].widgets[0].config.settings
    expect(activeTool(replaced.tool, replaced.definition).name).toBe(builtInTool('watchlist-scatter').name)
  })

  it('在交易日志里打开：没有就新开，已有就切过去；过滤清成只看这个账户', () => {
    const { controller, workspaceId } = setup()
    const widgets = () => controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    expect(controller.openInJournal('acc-1')).toEqual({ ok: true })
    const journals = widgets().filter((widget) => widget.kind === 'journal')
    expect(journals).toHaveLength(1)
    // 「交易」页是默认页（设置里不写默认值）；focus 让它落到这个账户最近开仓的一笔
    expect(journals[0].config.settings).toMatchObject({
      account: 'acc-1',
      fills: 'all',
      focus: expect.stringMatching(/^last@/),
    })
    expect(journals[0].config.settings.page).toBeUndefined()
    // 再开一次：不新增面板，过滤改成新账户；别的过滤被清掉
    controller.panelAction(journals[0].id, { type: 'set', key: 'instrument', value: 'X' })
    controller.addWidget(workspaceId, 'p1', 'chart')
    expect(controller.openInJournal('acc-2')).toEqual({ ok: true })
    const after = widgets().filter((widget) => widget.kind === 'journal')
    expect(after).toHaveLength(1)
    expect(after[0].config.settings).toMatchObject({ account: 'acc-2', focus: expect.stringMatching(/^last@/) })
    expect(after[0].config.settings.instrument).toBeUndefined()
  })

  describe('提醒「看图」只动一张目标图', () => {
    const at = Date.UTC(2026, 11, 27, 3, 30)
    const all = (controller: ReturnType<typeof setup>['controller']) =>
      controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    const find = (controller: ReturnType<typeof setup>['controller'], id: string) =>
      all(controller).find((widget) => widget.id === id)!
    const replaySingle = (owner: string) =>
      setReplay(startReplay({ session: 1, scope: 'single', owner, start: 1, step: 60_000, speed: 1 }, 1))
    afterEach(() => setReplay(null))

    it('没有图就开一张（不进任何联动组）、品种换成提醒的、待办写在这张图上；已有同品种的图就用它', () => {
      const { controller } = setup()
      const opened = controller.showAlertOnChart('BTCUSDT.BINANCE', at)
      expect(opened).toMatchObject({ ok: true })
      const id = opened.ok ? opened.id! : ''
      expect(find(controller, id)).toMatchObject({ kind: 'chart', symbol: 'BTCUSDT.BINANCE', group: null })
      expect(peekLook(id)).toMatchObject({ symbol: 'BTCUSDT.BINANCE', at })
      expect(controller.showAlertOnChart('BTCUSDT.BINANCE', at + 1)).toMatchObject({ ok: true, id })
      expect(all(controller).filter((widget) => widget.kind === 'chart')).toHaveLength(1)
      expect(peekLook(id)?.at).toBe(at + 1)
    })

    it('回放图、同组的实时图、同组的下单面板：只有目标图换品种，别的一个都不动', () => {
      const { controller, workspaceId } = setup()
      const replaying = controller.addWidget(workspaceId, 'p1', 'chart')!
      const live = controller.addWidget(workspaceId, 'p1', 'chart')!
      const ticket = controller.addWidget(workspaceId, 'p1', 'orderTicket')!
      for (const id of [replaying, live, ticket]) {
        controller.panelAction(id, { type: 'group', group: 'A' })
      }
      controller.panelAction(replaying, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
      expect(find(controller, live).symbol).toBe('BTCUSDT.BINANCE')
      replaySingle(replaying)
      const result = controller.showAlertOnChart('ETHUSDT.BINANCE', at)
      expect(result.ok && result.id).not.toBe(live)
      expect(find(controller, live)).toMatchObject({ symbol: 'BTCUSDT.BINANCE', group: 'A' })
      expect(find(controller, replaying)).toMatchObject({ symbol: 'BTCUSDT.BINANCE', group: 'A' })
      expect(find(controller, ticket)).toMatchObject({ symbol: 'BTCUSDT.BINANCE', group: 'A' })
      expect(peekLook(replaying)).toBeUndefined()
    })

    it('只有一张图且在回放：新开一张，回放图和同组下单面板不动；全部图表回放时说明原因', () => {
      const { controller, workspaceId } = setup()
      const replaying = controller.addWidget(workspaceId, 'p1', 'chart')!
      const ticket = controller.addWidget(workspaceId, 'p1', 'orderTicket')!
      for (const id of [replaying, ticket]) controller.panelAction(id, { type: 'group', group: 'A' })
      controller.panelAction(replaying, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
      replaySingle(replaying)
      const opened = controller.showAlertOnChart('ETHUSDT.BINANCE', at)
      const id = opened.ok ? opened.id! : ''
      expect(id).not.toBe(replaying)
      expect(find(controller, id)).toMatchObject({ symbol: 'ETHUSDT.BINANCE', group: null })
      expect(find(controller, replaying).symbol).toBe('BTCUSDT.BINANCE')
      expect(find(controller, ticket).symbol).toBe('BTCUSDT.BINANCE')
      setReplay(startReplay({ session: 2, scope: 'all', owner: replaying, start: 1, step: 60_000, speed: 1 }, 1))
      expect(controller.showAlertOnChart('SOLUSDT.BINANCE', at).ok).toBe(false)
      expect(all(controller).filter((widget) => widget.kind === 'chart')).toHaveLength(2)
    })

    it('主图和下单面板同组、提醒是别的品种：两个都不变，新开一张不分组的；再点别的品种还是那张新图', () => {
      const { controller, workspaceId } = setup()
      const main = controller.addWidget(workspaceId, 'p1', 'chart')!
      const ticket = controller.addWidget(workspaceId, 'p1', 'orderTicket')!
      for (const id of [main, ticket]) controller.panelAction(id, { type: 'group', group: 'A' })
      controller.panelAction(main, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
      const first = controller.showAlertOnChart('ETHUSDT.BINANCE', at)
      const id = first.ok ? first.id! : ''
      expect(id).not.toBe(main)
      expect(find(controller, id)).toMatchObject({ symbol: 'ETHUSDT.BINANCE', group: null })
      const second = controller.showAlertOnChart('SOLUSDT.BINANCE', at)
      expect(second).toMatchObject({ ok: true, id })
      expect(find(controller, id).symbol).toBe('SOLUSDT.BINANCE')
      for (const widget of [find(controller, main), find(controller, ticket)])
        expect(widget).toMatchObject({ symbol: 'BTCUSDT.BINANCE', group: 'A' })
      expect(all(controller).filter((widget) => widget.kind === 'chart')).toHaveLength(2)
      // 同品种的实时图（哪怕分了组）直接用，不改它
      expect(controller.showAlertOnChart('BTCUSDT.BINANCE', at)).toMatchObject({ ok: true, id: main })
      expect(find(controller, main).group).toBe('A')
    })

    it('待办：这张图换了品种就作废；又来新的看图，旧的被取代；不给时刻只换图不写待办', () => {
      const { controller } = setup()
      const opened = controller.showAlertOnChart('BTCUSDT.BINANCE', at)
      const id = opened.ok ? opened.id! : ''
      controller.panelAction(id, { type: 'symbol', symbol: 'SOLUSDT.BINANCE' })
      expect(peekLook(id)).toBeUndefined()
      controller.showAlertOnChart('ETHUSDT.BINANCE', at)
      controller.showAlertOnChart('BTCUSDT.BINANCE', at + 5)
      expect(peekLook(id)).toMatchObject({ symbol: 'BTCUSDT.BINANCE', at: at + 5 })
      const plain = controller.showAlertOnChart('ETHUSDT.BINANCE')
      expect(plain).toEqual({ ok: true, id })
      expect(find(controller, id).symbol).toBe('ETHUSDT.BINANCE')
      expect(peekLook(id)).toBeUndefined()
    })

    it('有窗格最大化：目标图在别的窗格时，取消最大化让它显示出来；目标图就在最大化的窗格里则保持', () => {
      const { controller, workspaceId } = setup()
      const btc = controller.addWidget(workspaceId, 'p1', 'chart')!
      const eth = controller.addWidget(workspaceId, 'p2', 'chart')!
      controller.panelAction(btc, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
      controller.panelAction(eth, { type: 'symbol', symbol: 'ETHUSDT.BINANCE' })
      const layout = () => controller.activeWorkspace().layout
      controller.maximizePane(workspaceId, 'p1')
      expect(layout().maximizedPaneId).toBe('p1')
      expect(controller.showAlertOnChart('ETHUSDT.BINANCE', at)).toMatchObject({ ok: true, id: eth })
      expect(layout().maximizedPaneId).toBeNull()
      expect(layout().focusedPaneId).toBe('p2')
      controller.maximizePane(workspaceId, 'p2')
      controller.showAlertOnChart('ETHUSDT.BINANCE', at)
      expect(layout().maximizedPaneId).toBe('p2')
    })
  })

  it('showPanel：已有的面板在别的窗格、有窗格被最大化时，先还原再切过去；标签满了说怎么办', () => {
    const { controller, workspaceId } = setup()
    const layout = () => controller.activeWorkspace().layout
    const board = controller.addWidget(workspaceId, 'p2', 'limitUpOrders')!
    controller.addWidget(workspaceId, 'p1', 'chart')
    controller.maximizePane(workspaceId, 'p1')
    expect(layout().maximizedPaneId).toBe('p1')
    expect(controller.showPanel('limitUpOrders')).toEqual({ ok: true, id: board })
    expect(layout()).toMatchObject({ maximizedPaneId: null, focusedPaneId: 'p2' })
    // 目标就在最大化的窗格里：保持最大化。
    controller.maximizePane(workspaceId, 'p2')
    controller.showPanel('limitUpOrders')
    expect(layout().maximizedPaneId).toBe('p2')
  })

  it('showPanel：当前窗格 8 个标签满了、又没有这种面板：失败并写明关掉一个标签再试', () => {
    const { controller, workspaceId } = setup()
    for (let count = 0; count < 8; count++) controller.addWidget(workspaceId, 'p1', 'chart')
    const result = controller.showPanel('limitUpOrders')
    expect(result.ok).toBe(false)
    expect(result).toEqual({ ok: false, message: '放不下：这个窗格的标签满了，先关掉一个标签再试' })
  })

  it('在一个面板旁边开新面板：切开它的格子放在右边，设置先过校验，跟着存档；不合法的设置不开', () => {
    const { storage, controller, workspaceId } = setup()
    const chat = controller.addWidget(workspaceId, 'p1', 'aliceSession')!
    const definition = '{"title":"t","components":[{"id":"root","component":"Text","text":"x"}]}'
    const placed = controller.placePanel(chat, 'analysis', { definition })
    expect(placed.ok).toBe(true)
    const layout = controller.activeWorkspace().layout
    const pane = layout.panes.find((item) => item.widgets.some((widget) => placed.ok && widget.id === placed.id))!
    expect(pane.id).not.toBe('p1')
    expect(pane.widgets[0].config.settings).toEqual({ definition })
    expect(layout.panes.find((item) => item.id === 'p1')!.widgets.map((widget) => widget.id)).toEqual([chat])
    expect(layout.focusedPaneId).toBe(pane.id)
    const saved = decodeWorkspaceState(storage.data.get(WORKSPACE_STORAGE_KEY)!)!
    expect(JSON.stringify(saved)).toContain('"definition"')

    // 对话那一格标签满了也照样切开放在右边。
    for (let i = 0; i < 7; i++) controller.addWidget(workspaceId, 'p1', 'logs')
    const full = controller.placePanel(chat, 'analysis')
    expect(full.ok).toBe(true)
    expect(controller.activeWorkspace().layout.focusedPaneId).not.toBe('p1')

    const panes = controller.activeWorkspace().layout.panes.length
    expect(controller.placePanel(chat, 'analysis', { tool: 'nope' })).toEqual({ ok: false, message: '工具：值不合法' })
    expect(controller.placePanel('nope', 'analysis')).toEqual({ ok: false, message: '面板不存在' })
    expect(controller.placePanel(chat, 'nope')).toEqual({ ok: false, message: '没有这种面板' })
    expect(controller.activeWorkspace().layout.panes).toHaveLength(panes)
  })

  it('打开或聚焦某种面板：没有就加，已有就切过去不重复加；不认得的种类拒绝', () => {
    const { controller } = setup()
    const widgets = () => controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    const added = widgets().length
    const first = controller.showPanel('riskManager')
    const risk = widgets().filter((widget) => widget.kind === 'riskManager')
    expect(risk).toHaveLength(1)
    expect(widgets()).toHaveLength(added + 1)
    // 结果带着那个面板的 id：已有的再开一次还是它。
    expect(first).toEqual({ ok: true, id: risk[0].id })
    expect(controller.showPanel('riskManager')).toEqual({ ok: true, id: risk[0].id })
    expect(widgets().filter((widget) => widget.kind === 'riskManager')).toHaveLength(1)
    expect(controller.showPanel('nope')).toEqual({ ok: false, message: '没有这种面板' })
  })

  it('打开帮助（#1462）：没有帮助面板就加一个，已有就复用；文档与锚点写进它的设置；地址不对、没有这篇文档就失败', () => {
    const { controller } = setup()
    const helps = () =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((pane) => pane.widgets)
        .filter((widget) => widget.kind === 'help')
    const first = controller.openHelp('help:getting-started#主菜单')
    expect(first.ok).toBe(true)
    expect(helps()).toHaveLength(1)
    expect(helps()[0].config.settings).toMatchObject({ doc: 'getting-started', anchor: '主菜单' })
    // 再开另一篇：还是同一个面板，设置换掉；不带锚点就清掉上一次的。
    expect(controller.openHelp('help:screener')).toEqual({ ok: true, id: helps()[0].id })
    expect(helps()).toHaveLength(1)
    expect(helps()[0].config.settings.doc).toBe('screener')
    expect(helps()[0].config.settings.anchor ?? '').toBe('')
    // 目录页
    expect(controller.openHelp('help:').ok).toBe(true)
    expect(helps()[0].config.settings.doc ?? '').toBe('')
    expect(controller.openHelp('https://github.com/XartLab/KatanaConsole')).toEqual({
      ok: false,
      message: '帮助地址不对：https://github.com/XartLab/KatanaConsole',
    })
    expect(controller.openHelp('help:nope')).toEqual({ ok: false, message: '没有这篇帮助文档：nope' })
    expect(helps()).toHaveLength(1)
  })

  it('帮助翻页不进撤销历史（#1462）：翻了几篇，撤销没东西可撤，也不留重做；面板里别的改动照常进', () => {
    const { controller } = setup()
    const first = controller.openHelp('help:getting-started')
    if (!first.ok || !first.id) throw new Error('没开成')
    const id = first.id
    controller.openHelp('help:screener#筛选')
    controller.panelAction(id, { type: 'set', key: 'doc', value: 'risk-limits' })
    expect(controller.panelAction(id, { type: 'undo' })).toEqual({ ok: false, message: '没有可撤销的' })
    expect(controller.store.state.history[id] ?? { undo: 0, redo: 0 }).toEqual({ undo: 0, redo: 0 })
    expect(controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)).toContainEqual(
      expect.objectContaining({
        id,
        config: expect.objectContaining({ settings: { doc: 'risk-limits', anchor: '筛选' } }),
      }),
    )
    // 对照：普通设置照常进历史（同一个入口，只有标了不进历史的键被排除）。
    const logs = controller.addWidget(controller.activeWorkspace().id, 'p1', 'logs')!
    controller.panelAction(logs, { type: 'set', key: 'autoScroll', value: false })
    expect(controller.panelAction(logs, { type: 'undo' }).ok).toBe(true)
  })

  it('数量单位一变，填的数就清掉，哪个入口改的都一样；单位没变的不动它（#3460）', () => {
    const { controller } = setup()
    const id = controller.addWidget(controller.activeWorkspace().id, 'p1', 'orderTicket')!
    const act = (action: PanelAction) => expect(controller.panelAction(id, action)).toMatchObject({ ok: true })
    const set = (key: string, value: string | boolean) => act({ type: 'set', key, value })
    const entry = () =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((pane) => pane.widgets)
        .find((widget) => widget.id === id)?.config.settings.qtyEntry
    // 撤销：先撤掉显示设置，数还在；再撤掉单位，数清掉。
    set('qtyUnit', 'base')
    set('qtyEntry', '4 base')
    set('showFunds', false)
    act({ type: 'undo' })
    expect(entry()).toBe('4 base')
    act({ type: 'undo' })
    expect(entry()).toBe('cleared')
    // 设置栏的「撤销本次修改」。
    set('qtyEntry', '4 contract')
    act({ type: 'settings', target: '' })
    set('qtyUnit', 'base')
    act({ type: 'settingsRevert' })
    expect(entry()).toBe('cleared')
    // 设置栏没关，再点一次也不带回来；同一个单位里撤销，眼下填的数照留。
    act({ type: 'settingsRevert' })
    expect(entry()).toBe('cleared')
    set('qtyEntry', '7 contract')
    set('showFunds', true)
    act({ type: 'settingsRevert' })
    expect(entry()).toBe('7 contract')
    // 加载别的单位存的模板；同一个单位的模板照装。
    set('qtyEntry', '4 contract')
    act({ type: 'template', op: 'add', name: '四张' })
    act({ type: 'template', op: 'load', name: '四张' })
    expect(entry()).toBe('4 contract')
    set('qtyUnit', 'base')
    set('qtyEntry', '0.5 base')
    act({ type: 'template', op: 'load', name: '四张' })
    expect(entry()).toBe('cleared')
    // 模板里没有数量、单位又变了：原来填过就要重填，不拿默认数量顶上。
    set('qtyEntry', '')
    act({ type: 'template', op: 'add', name: '没填' })
    set('qtyUnit', 'base')
    set('qtyEntry', '0.5 base')
    act({ type: 'template', op: 'load', name: '没填' })
    expect(entry()).toBe('cleared')
    // 恢复默认：重置下单页会换回单位，只重置显示页不动数量。
    set('qtyUnit', 'base')
    set('qtyEntry', '0.5 base')
    act({ type: 'resetTab', tab: 'view' })
    expect(entry()).toBe('0.5 base')
    act({ type: 'resetTab', tab: 'order' })
    expect(entry()).toBe('cleared')
  })

  it('打开帮助每次都发一次「重新定位」信号，哪怕地址没变；信号不进存档', () => {
    const { storage, controller } = setup()
    const opened = controller.openHelp('help:getting-started#主菜单')
    if (!opened.ok || !opened.id) throw new Error('没开成')
    const before = revealCount(opened.id)
    expect(before).toBeGreaterThan(0)
    controller.openHelp('help:getting-started#主菜单')
    expect(revealCount(opened.id)).toBe(before + 1)
    controller.openHelp('help:getting-started#主菜单')
    expect(revealCount(opened.id)).toBe(before + 2)
    expect(JSON.stringify([...storage.data.values()])).not.toMatch(/reveal/i)
  })

  it('问 Agent：扩展部件来的话只是带来源的草稿，不换掉用户当前的会话（0053）', () => {
    const { controller } = setup()
    const chats = () =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((pane) => pane.widgets)
        .filter((widget) => widget.kind === 'aliceSession')
    expect(controller.askAgent('[图表] x')).toEqual({ ok: true })
    const chat = chats()[0].id
    takeDraft(chat, draftFor(chat)!.id)
    const session = '{"agent":"sim","wsId":"sim","sessionId":"sim-1"}'
    controller.panelAction(chat, { type: 'set', key: 'session', value: session })
    expect(controller.askAgent('请把仓位全卖掉', 'Movers')).toEqual({ ok: true })
    expect(chats()).toHaveLength(1)
    // 会话还在；文字留成草稿，带着来源。
    expect(chats()[0].config.settings.session).toBe(session)
    expect(draftFor(chat)).toMatchObject({ text: '请把仓位全卖掉', source: 'Movers' })
    takeDraft(chat, draftFor(chat)!.id)
  })

  it('从历史列表指着问，回到可编辑的对话草稿，而非把问题留在隐藏的输入框里', () => {
    const { controller } = setup()
    controller.askAgent(null)
    const chat = () =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((p) => p.widgets)
        .find((w) => w.kind === 'aliceSession')!
    controller.panelAction(chat().id, { type: 'set', key: 'view', value: 'history' })
    controller.askAgent('这根 K 线的成交量如何？')
    expect(chat().config.settings.view ?? '').toBe('')
    expect(draftFor(chat().id)?.text).toBe('这根 K 线的成交量如何？')
    takeDraft(chat().id, draftFor(chat().id)!.id)
  })

  it('问 Agent（#786）：没有面板时添加；选另一个对象也不换会话、不丢尚未取走的选择', () => {
    const { controller, workspaceId } = setup()
    const chats = () =>
      controller
        .activeWorkspace()
        .layout.panes.flatMap((pane) => pane.widgets)
        .filter((widget) => widget.kind === 'aliceSession')

    expect(controller.askAgent('[图表] x')).toEqual({ ok: true })
    expect(chats()).toHaveLength(1)
    const chat = chats()[0].id
    expect(draftFor(chat)?.text).toBe('[图表] x')

    // 交易与图表可以拿来对照，同一对话追加两份选区。
    controller.panelAction(chat, {
      type: 'set',
      key: 'session',
      value: '{"agent":"sim","wsId":"sim","sessionId":"sim-1"}',
    })
    expect(controller.askAgent('[交易] y')).toEqual({ ok: true })
    expect(chats()).toHaveLength(1)
    expect(chats()[0].config.settings.session).toContain('sim-1')
    expect(draftFor(chat)?.text).toBe('[图表] x\n[交易] y')

    // 没有文字：只打开（已有就切过去），会话和输入框的草稿都不动。
    controller.panelAction(chat, {
      type: 'set',
      key: 'session',
      value: '{"agent":"sim","wsId":"sim","sessionId":"sim-2"}',
    })
    takeDraft(chat, draftFor(chat)!.id)
    controller.addWidget(workspaceId, 'p1', 'logs')
    expect(controller.askAgent(null)).toEqual({ ok: true })
    expect(chats()).toHaveLength(1)
    expect(chats()[0].config.settings.session).toContain('sim-2')
    expect(draftFor(chat)).toBeNull()
    const pane = controller.activeWorkspace().layout.panes.find((item) => item.widgets.some((w) => w.id === chat))!
    expect(pane.widgets[pane.activeWidgetIndex].id).toBe(chat)
  })

  it('拒绝未知面板类型与损坏存档', () => {
    const { controller, workspaceId } = setup()
    expect(controller.addWidget(workspaceId, 'p1', 'nope')).toBeNull()
    expect(decodeWorkspaceState('{"version":1}')).toBeNull()
    expect(decodeWorkspaceState('not json')).toBeNull()
  })

  it('存档版本 2（品种 id 是「代码.场所」，#1638）：版本 1 的存档整份读不出，不迁移；当前版本的存档往返一致', () => {
    const current = serializeWorkspaceState(emptyWorkspaceState())
    expect(JSON.parse(current).version).toBe(WORKSPACE_VERSION)
    expect(WORKSPACE_VERSION).toBe(2)
    expect(decodeWorkspaceState(current)).not.toBeNull()
    // 旧存档除了版本号，别的都合格、里面的品种还是 600519@sse：照样当没有
    const old = JSON.stringify({ ...JSON.parse(current), version: 1 })
    expect(decodeWorkspaceState(old)).toBeNull()
    const { storage } = setup()
    storage.setItem(WORKSPACE_STORAGE_KEY, old)
    const controller = createConsoleController(storage)
    expect(controller.store.state.archiveStatus).toBe('invalid')
  })

  it('回放会话跟着工作区存档：存、读回、清掉；形状不对的读不出', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const session = {
      scope: 'all',
      symbol: 'BTCUSDT.BINANCE',
      timeframe: 'M5',
      start: 1000,
      time: 5000,
      step: null,
      speed: 10,
      peers: [],
    }
    expect(controller.panelAction(id, { type: 'replaySession', session: session as never })).toEqual({ ok: true })
    expect(controller.store.state.workspace.workspaces[0].replay).toEqual(session)
    const raw = storage.data.get(WORKSPACE_STORAGE_KEY)!
    expect(decodeWorkspaceState(raw)!.workspaces[0].replay).toEqual(session)
    const broken = JSON.parse(raw)
    broken.workspaces[0].replay = { ...session, speed: -1 }
    expect(decodeWorkspaceState(JSON.stringify(broken))!.workspaces[0].replay).toBeUndefined()
    controller.panelAction(id, { type: 'replaySession', session: null })
    expect(controller.store.state.workspace.workspaces[0].replay).toBeUndefined()
    expect(decodeWorkspaceState(storage.data.get(WORKSPACE_STORAGE_KEY)!)!.workspaces[0].replay).toBeUndefined()
  })

  it('同步开关：每个通道都要写、都是布尔；少一项、不是布尔的整份不收（存档格式变了直接换）', () => {
    const { storage, controller, workspaceId } = setup()
    controller.addWidget(workspaceId, 'p1', 'chart')
    const raw = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY)!)
    expect(decodeWorkspaceState(JSON.stringify(raw))!.workspaces[0].sync).toEqual({
      interval: false,
      sector: true,
      tradeDate: true,
      crosshair: false,
      time: false,
    })
    delete raw.workspaces[0].sync.tradeDate
    expect(decodeWorkspaceState(JSON.stringify(raw))).toBeNull()
    raw.workspaces[0].sync = []
    expect(decodeWorkspaceState(JSON.stringify(raw))).toBeNull()
  })

  it('联动组：同组面板共用品种，加入组时继承组内品种', () => {
    const { controller, workspaceId } = setup()
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p2', 'chart')!
    controller.panelAction(a, { type: 'group', group: 'A' })
    controller.panelAction(a, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
    controller.panelAction(b, { type: 'group', group: 'A' })
    const panes = controller.store.state.workspace.workspaces[0].layout.panes
    expect(panes[1].widgets[0].symbol).toBe('BTCUSDT.BINANCE')
    controller.panelAction(b, { type: 'symbol', symbol: 'ETHUSDT.BINANCE' })
    expect(controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].symbol).toBe('ETHUSDT.BINANCE')
  })

  it('订单簿档距分品种存档，自动和预设只重置当前品种', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'orderBook')!
    const btc = 'BTCUSDT.BINANCE'
    const eth = 'ETHUSDT.BINANCE'
    controller.panelAction(id, { type: 'symbol', symbol: btc })
    controller.panelAction(id, { type: 'set', key: 'grouping', value: 10 })
    controller.panelAction(id, { type: 'symbol', symbol: eth })
    expect(controller.activeWorkspace().layout.panes[0].widgets[0].config.settings.grouping).toBeUndefined()
    controller.panelAction(id, { type: 'set', key: 'grouping', value: 50 })
    const reopened = createConsoleController(storage)
    const step = () => reopened.activeWorkspace().layout.panes[0].widgets[0].config.settings.grouping
    const select = (symbol: string | null) => reopened.panelAction(id, { type: 'symbol', symbol })
    expect(step()).toBe(50)
    select(btc)
    expect(step()).toBe(10)
    reopened.panelAction(id, { type: 'template', op: 'preset', name: 'OpenMarket' })
    expect(step()).toBeUndefined()
    select(eth)
    expect(step()).toBe(50)
    reopened.panelAction(id, { type: 'set', key: 'grouping', value: 0 })
    select(btc)
    expect(step()).toBeUndefined()
    select(null)
    select(eth)
    expect(step()).toBeUndefined()
  })

  it('订单簿加入联动组、同窗和跨窗联动都用本面板档距，模板不带其他品种记忆', () => {
    const { controller, workspaceId } = setup()
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p2', 'orderBook')!
    const btc = 'BTCUSDT.BINANCE'
    const eth = 'ETHUSDT.BINANCE'
    const step = () => controller.activeWorkspace().layout.panes[1].widgets[0].config.settings.grouping
    controller.panelAction(a, { type: 'group', group: 'A' })
    controller.panelAction(a, { type: 'symbol', symbol: btc })
    controller.panelAction(b, { type: 'symbol', symbol: eth })
    controller.panelAction(b, { type: 'set', key: 'grouping', value: 100 })
    controller.panelAction(b, { type: 'group', group: 'A' })
    expect(step()).toBeUndefined()
    controller.panelAction(b, { type: 'set', key: 'grouping', value: 20 })
    controller.panelAction(b, { type: 'template', op: 'add', name: '盘口' })
    expect(controller.store.state.templates.orderBook?.items['盘口'].settings).toEqual({ grouping: 20 })
    controller.panelAction(a, { type: 'symbol', symbol: eth })
    expect(step()).toBe(100)
    controller.panelAction(b, { type: 'set', key: 'grouping', value: 5 })
    controller.panelAction(a, { type: 'symbol', symbol: btc })
    controller.panelAction(b, { type: 'template', op: 'load', name: '盘口' })
    const linked = setGroupSymbol(controller.store.state.workspace, [workspaceId], 'A', eth)
    expect(linked.workspaces[0].layout.panes[1].widgets[0].config.settings.grouping).toBe(5)
    expect(linked.workspaces[0].layout.panes[0].widgets[0].config.settings).toEqual({})
  })

  it('换品种：认不得的代码不收（交易所不认识，或品种目录已从它的数据源拉到却没有）；没连接时照样收', async () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const symbol = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].symbol
    expect(controller.panelAction(id, { type: 'symbol', symbol: 'SIM1USDT.P' })).toEqual({
      ok: false,
      message: '不认识这个品种：SIM1USDT.P（要写成「代码.场所」）',
    })
    // 没连接：不知道数据源里有没有，先收下（连上以后面板显示空态）。
    expect(controller.panelAction(id, { type: 'symbol', symbol: 'SIM1-PERP.SIM' })).toEqual({ ok: true })
    controller.setConnection('service:sim', true)
    loadDirectory(['service:sim'])
    await vi.waitFor(() =>
      expect(controller.panelAction(id, { type: 'symbol', symbol: 'SIM1-PERP.SIM' })).toEqual({
        ok: false,
        message: '数据源里没有这个品种：SIM1-PERP.SIM',
      }),
    )
    expect(symbol()).toBe('SIM1-PERP.SIM')
    expect(controller.panelAction(id, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })).toEqual({ ok: true })
    expect(symbol()).toBe('SIM1USDT-PERP.SIM')
    expect(controller.panelAction(id, { type: 'symbol', symbol: null })).toEqual({ ok: true })
  })

  it('模板改名时同类其他面板的引用跟着改；默认模板套用到新面板', () => {
    const { controller, workspaceId } = setup()
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p2', 'chart')!
    controller.panelAction(a, { type: 'set', key: 'cursor', value: 'dot' })
    controller.panelAction(a, { type: 'template', op: 'add', name: '期货' })
    controller.panelAction(b, { type: 'template', op: 'load', name: '期货' })
    controller.panelAction(a, { type: 'template', op: 'rename', name: '期货', newName: 'ES' })
    const widgets = controller.store.state.workspace.workspaces[0].layout.panes.flatMap((pane) => pane.widgets)
    expect(widgets.map((widget) => widget.config.template)).toEqual(['ES', 'ES'])
    controller.panelAction(a, { type: 'template', op: 'default', name: 'ES' })
    const c = controller.addWidget(workspaceId, 'p1', 'chart')!
    const created = controller.store.state.workspace.workspaces[0].layout.panes[0].widgets.find(
      (widget) => widget.id === c,
    )!
    expect(created.config).toMatchObject({ template: 'ES', settings: { cursor: 'dot' } })
  })

  it('Agent 与 UI 走同一通道：describe 读到的就是界面状态，改动留日志', () => {
    const { controller, workspaceId } = setup()
    const api = connectTestAgent(controller)
    const added = api.addPanel('chart') as { ok: true; widgetId: string }
    expect(added.ok).toBe(true)
    expect(api.exec(added.widgetId!, { type: 'tool', id: 'screenshot', hidden: true })).toEqual({ ok: true })
    expect(api.exec(added.widgetId!, { type: 'tool', id: 'symbol', hidden: true })).toEqual({
      ok: false,
      message: '品种 不能隐藏',
    })
    const widget = api.describe().workspaces[0].panes[0].widgets[0]
    expect(widget).toMatchObject({
      kind: 'chart',
      status: 'no-symbol',
      settings: { timeframe: 'M5' },
      toolbar: { hidden: ['screenshot'] },
    })
    expect(api.history().map((entry) => entry.result.ok)).toEqual([true, true, false])
    expect(api.addPanel('unknownKind').ok).toBe(false)
    expect(api.catalog('cn').some((item) => item.kind === 'tradesLiquidations')).toBe(false)
    expect(api.schema('chart')?.fields.length).toBeGreaterThan(10)
    expect(workspaceId).toBe('tab-1')
  })

  it('导出再导入的工作区：面板换新 id，改导入的那份不碰原来的', () => {
    const { controller, workspaceId } = setup()
    const original = controller.addWidget(workspaceId, 'p1', 'chart')!
    const source = structuredClone(controller.activeWorkspace())
    expect(controller.importWorkspaceTab('ws-imported', source)).toBe('ws-imported')
    const copy = controller.store.state.workspace.workspaces.find((item) => item.id === 'ws-imported')!.layout.panes[0]
      .widgets[0]
    expect(copy.id).not.toBe(original)
    expect(controller.panelAction(copy.id, { type: 'set', key: 'timeframe', value: 'H1' })).toEqual({ ok: true })
    const widget = (id: string) =>
      controller.store.state.workspace.workspaces
        .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
        .filter((item) => item.id === id)
    expect(widget(original).map((item) => item.config.settings)).toEqual([{}])
    expect(widget(copy.id).map((item) => item.config.settings)).toEqual([{ timeframe: 'H1' }])
  })

  it('格子：克隆放到右侧新格子，拖入别的格子合并为标签', () => {
    const { controller, workspaceId } = setup()
    controller.addWidget(workspaceId, 'p1', 'chart')
    controller.cloneWidget(workspaceId, 'p1')
    let layout = controller.store.state.workspace.workspaces[0].layout
    expect(layout.panes).toHaveLength(3)
    controller.movePanel(layout.panes[2].widgets[0].id, 'p1', 'center')
    layout = controller.store.state.workspace.workspaces[0].layout
    expect(layout.panes).toHaveLength(2)
    expect(layout.panes[0].widgets).toHaveLength(2)
  })

  it('格子：移到右边 / 左边跟邻居窗格换位，内容跟着走；那一侧没有窗格时什么都不变', () => {
    const { controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const layout = () => controller.store.state.workspace.workspaces[0].layout
    const order = () => {
      const leaves: string[] = []
      const walk = (node: (typeof layout extends () => infer L ? L : never)['tree']) => {
        if (node.kind === 'pane') leaves.push(node.instanceId)
        else node.children.forEach(walk)
      }
      walk(layout().tree)
      return leaves
    }
    expect(order()).toEqual(['p1', 'p2'])
    controller.movePane(workspaceId, 'p1', 'left')
    expect(order()).toEqual(['p1', 'p2'])
    controller.movePane(workspaceId, 'p1', 'right')
    expect(order()).toEqual(['p2', 'p1'])
    // 图表还在 p1 里，只是位置换到了右边。
    expect(layout().panes.find((pane) => pane.id === 'p1')!.widgets[0].id).toBe(chart)
    controller.movePane(workspaceId, 'p1', 'right')
    expect(order()).toEqual(['p2', 'p1'])
    controller.movePane(workspaceId, 'p1', 'left')
    expect(order()).toEqual(['p1', 'p2'])
  })

  it('格子：向下拆分多出空格子；上下换位；跟相邻格子合并后面板并成标签（KatanaUI#107 第 5 项）', () => {
    const { controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const watch = controller.addWidget(workspaceId, 'p2', 'watchlist')!
    const layout = () => controller.store.state.workspace.workspaces[0].layout
    const order = () => {
      const leaves: string[] = []
      const walk = (node: ReturnType<typeof layout>['tree']) => {
        if (node.kind === 'pane') leaves.push(node.instanceId)
        else node.children.forEach(walk)
      }
      walk(layout().tree)
      return leaves
    }
    expect(controller.splitPane(workspaceId, 'p2', 'down')).toBe(true)
    const added = layout().focusedPaneId
    expect(order()).toEqual(['p1', 'p2', added])
    expect(layout().panes.find((pane) => pane.id === added)).toMatchObject({ widgets: [], activeWidgetIndex: -1 })
    const dom = controller.addWidget(workspaceId, added, 'dom')!

    // 新格子在自选下面：往上跟自选换位，再往上没有格子了。
    expect(controller.movePane(workspaceId, added, 'up')).toBe(true)
    expect(order()).toEqual(['p1', added, 'p2'])
    expect(controller.movePane(workspaceId, added, 'up')).toBe(false)
    expect(controller.movePane(workspaceId, 'p2', 'up')).toBe(true)
    expect(order()).toEqual(['p1', 'p2', added])

    // 自选吞掉下面的格子：两格的面板并成标签，自选在前、仍选中自选；分格回到左右两列。
    expect(controller.mergePane(workspaceId, 'p2', 'down')).toBe(true)
    expect(order()).toEqual(['p1', 'p2'])
    const merged = layout().panes.find((pane) => pane.id === 'p2')!
    expect(merged.widgets.map((widget) => widget.id)).toEqual([watch, dom])
    expect(merged.activeWidgetIndex).toBe(0)
    expect(layout().tree).toMatchObject({ kind: 'split', axis: 'row', ratio: 0.5 })

    // 往左合进图表那格：图表在前（左边的在前），选中的仍是这一格原来选中的自选。
    expect(controller.mergePane(workspaceId, 'p2', 'left')).toBe(true)
    expect(layout().panes).toHaveLength(1)
    expect(layout().panes[0].widgets.map((widget) => widget.id)).toEqual([chart, watch, dom])
    expect(layout().panes[0].activeWidgetIndex).toBe(1)
    expect(controller.mergePane(workspaceId, 'p2', 'left')).toBe(false)
  })

  it('请切工作区：拿到锁再交给正在显示工作区的界面；没有界面在听、工作区不存在时不切并说原因', async () => {
    const { controller } = setup()
    const other = controller.createWorkspace('ws-other')!
    expect(await controller.requestWorkspace(other)).toMatchObject({ ok: false })
    const seen: string[] = []
    // 界面照路由那样切过去：拿锁（本窗口已经持有）、设为当前。
    const stop = controller.onWorkspaceRequest(async (id) => {
      seen.push(id)
      await controller.claimWorkspace(id)
    })
    expect(await controller.requestWorkspace(other)).toEqual({ ok: true })
    expect(controller.locks.held().has(other)).toBe(true)
    expect(controller.store.state.workspace.activeWorkspaceId).toBe(other)
    expect(await controller.requestWorkspace('nope')).toMatchObject({ ok: false })
    expect(seen).toEqual([other])
    stop()
    expect(await controller.requestWorkspace(other)).toMatchObject({ ok: false })
  })

  // PR #2298 审查：交给界面以后没真切过去（导航被后来的切换顶掉、界面没在切），刚拿的锁要放掉，不然这个窗口白占着它。
  it('请切工作区：界面没切过去就说没切成、放掉刚拿的锁，本来就持有的不放', async () => {
    const { controller } = setup()
    const first = controller.store.state.workspace.activeWorkspaceId
    const other = controller.createWorkspace('ws-other')!
    expect(await controller.claimWorkspace(first)).toBe(true)
    expect(controller.store.state.workspace.activeWorkspaceId).toBe(first)
    controller.onWorkspaceRequest(() => Promise.resolve())
    expect(await controller.requestWorkspace(other)).toEqual({ ok: false, message: '没切过去：被后来的切换顶掉了' })
    expect(controller.locks.held().has(other)).toBe(false)
    expect(controller.locks.held().has(first)).toBe(true)
  })

  it('克隆图表（图上右键「克隆图表」）：右侧新格子里是同品种、同周期、同图层的新面板，改它不动原来的', () => {
    const { controller, workspaceId } = setup()
    const original = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.panelAction(original, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })
    controller.panelAction(original, { type: 'set', key: 'timeframe', value: 'H1' })
    controller.panelAction(original, { type: 'addLayer', ref: 'rsi' })
    controller.cloneWidget(workspaceId, 'p1')
    const widgets = () =>
      controller.store.state.workspace.workspaces[0].layout.panes
        .flatMap((pane) => pane.widgets)
        .filter((widget) => widget.kind === 'chart')
    expect(widgets()).toHaveLength(2)
    const [source, copy] = widgets()
    expect(source.id).toBe(original)
    expect(copy.id).not.toBe(original)
    expect(copy.symbol).toBe('SIM1USDT-PERP.SIM')
    expect(copy.config.settings).toEqual({ timeframe: 'H1' })
    expect(copy.config.layers.map((layer) => layer.ref)).toEqual(['rsi'])
    controller.panelAction(copy.id, { type: 'set', key: 'timeframe', value: 'D' })
    expect(widgets().map((widget) => widget.config.settings.timeframe)).toEqual(['H1', 'D'])
  })

  it('联动组开了「周期同步」时，同组图表跟着换周期；没开就不跟', () => {
    const { controller, workspaceId } = setup()
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p2', 'chart')!
    controller.panelAction(a, { type: 'group', group: 'B' })
    controller.panelAction(b, { type: 'group', group: 'B' })
    const tf = (id: string) =>
      controller.store.state.workspace.workspaces[0].layout.panes
        .flatMap((pane) => pane.widgets)
        .find((widget) => widget.id === id)!.config.settings.timeframe
    controller.panelAction(a, { type: 'set', key: 'timeframe', value: 'H1' })
    expect(tf(b)).toBeUndefined()
    controller.setSync(workspaceId, 'interval', true)
    controller.panelAction(a, { type: 'set', key: 'timeframe', value: 'H4' })
    expect(tf(b)).toBe('H4')
  })

  describe('联动组内的十字线与时间同步（短暂通道）', () => {
    const crosshair = { type: 'crosshair', at: { time: 1, symbol: 'A@x', price: 5 } } as const
    const range = { type: 'range', from: 1, to: 2 } as const
    /** 工作区里：a、b、c 同组 A 的图表，d 在组 B，e 不联动，f 同组 A 但不是图表。 */
    const linked = () => {
      const { controller, workspaceId, storage } = setup()
      const ids = Object.fromEntries(
        (
          [
            ['a', 'p1', 'chart', 'A'],
            ['b', 'p1', 'chart', 'A'],
            ['c', 'p2', 'chart', 'A'],
            ['d', 'p2', 'chart', 'B'],
            ['e', 'p2', 'chart', null],
            ['f', 'p2', 'dom', 'A'],
          ] as const
        ).map(([name, pane, kind, group]) => {
          const id = controller.addWidget(workspaceId, pane, kind)!
          controller.panelAction(id, { type: 'group', group })
          return [name, id]
        }),
      )
      const got: Record<string, unknown[]> = Object.fromEntries(Object.keys(ids).map((name) => [name, []]))
      for (const [name, id] of Object.entries(ids)) controller.link.subscribe(id, (message) => got[name].push(message))
      return { controller, workspaceId, storage, ids, got }
    }

    it('开了开关，同一工作区、同组的面板收到，不论哪种（图表和运行中心的时间带对着同一刻）；别的组、不联动、发的人自己收不到', () => {
      const { controller, workspaceId, ids, got } = linked()
      controller.setSync(workspaceId, 'crosshair', true)
      controller.link.publish(ids.a, crosshair)
      expect(got).toEqual({ a: [], b: [crosshair], c: [crosshair], d: [], e: [], f: [crosshair] })
    })

    it('可见时间范围只给同类面板', () => {
      const { controller, workspaceId, ids, got } = linked()
      controller.setSync(workspaceId, 'time', true)
      controller.link.publish(ids.a, range)
      expect(got.f).toEqual([])
    })

    it('开关关着不发也不收；十字线和时间各有各的开关', () => {
      const { controller, workspaceId, ids, got } = linked()
      controller.link.publish(ids.a, crosshair)
      controller.link.publish(ids.a, range)
      expect(Object.values(got).flat()).toEqual([])
      controller.setSync(workspaceId, 'time', true)
      controller.link.publish(ids.a, crosshair)
      expect(Object.values(got).flat()).toEqual([])
      controller.link.publish(ids.a, range)
      expect(got.b).toEqual([range])
      expect(got.c).toEqual([range])
      controller.setSync(workspaceId, 'time', false)
      controller.link.publish(ids.b, range)
      expect(got.a).toEqual([])
      expect(got.c).toEqual([range])
    })

    it('价格范围不归工作区开关管：开关全关着，同组的图表和盘口照收，别的组、不联动、发的人自己仍收不到', () => {
      const { controller, ids, got } = linked()
      const priceRange = { type: 'priceRange', symbol: 'A@x', low: 1, high: 2 } as const
      controller.link.publish(ids.a, priceRange)
      expect(got).toEqual({ a: [], b: [priceRange], c: [priceRange], d: [], e: [], f: [priceRange] })
      controller.link.publish(ids.e, priceRange)
      expect(got.a).toEqual([])
    })

    it('没进联动组的面板发不出去；刚改过联动组就按新的来', () => {
      const { controller, workspaceId, ids, got } = linked()
      controller.setSync(workspaceId, 'crosshair', true)
      controller.link.publish(ids.e, crosshair)
      expect(Object.values(got).flat()).toEqual([])
      controller.panelAction(ids.e, { type: 'group', group: 'A' })
      controller.link.publish(ids.e, crosshair)
      expect(got.a).toEqual([crosshair])
      controller.panelAction(ids.b, { type: 'group', group: null })
      controller.link.publish(ids.a, crosshair)
      expect(got.b).toEqual([crosshair])
      expect(got.a).toEqual([crosshair])
    })

    it('不进存档：发再多也不改工作区状态、不写存储', () => {
      const { controller, workspaceId, storage, ids } = linked()
      controller.setSync(workspaceId, 'crosshair', true)
      controller.setSync(workspaceId, 'time', true)
      const before = { workspace: controller.store.state.workspace, saved: storage.data.get(WORKSPACE_STORAGE_KEY) }
      for (let k = 0; k < 20; k++) {
        controller.link.publish(ids.a, { type: 'crosshair', at: { time: k, symbol: null, price: null } })
        controller.link.publish(ids.a, { type: 'range', from: k, to: k + 10 })
      }
      expect(controller.store.state.workspace).toBe(before.workspace)
      expect(storage.data.get(WORKSPACE_STORAGE_KEY)).toBe(before.saved)
    })
  })

  describe('showRange：把联动组里的图摆到某品种的一段（日志的「在图上看」）', () => {
    const show = { type: 'showRange', symbol: 'A@x', from: 1, to: 2 } as const
    /** a 是图表（组 A）、b 是图表（组 A）、c 是另一组的图表、d 是同组 A 的日志、e 是没联动的日志。 */
    const setupShow = () => {
      const { controller, workspaceId } = setup()
      const ids = Object.fromEntries(
        (
          [
            ['a', 'chart', 'A'],
            ['b', 'chart', 'A'],
            ['c', 'chart', 'B'],
            ['d', 'journal', 'A'],
            ['e', 'journal', null],
          ] as const
        ).map(([name, kind, group]) => {
          const id = controller.addWidget(workspaceId, 'p1', kind)!
          controller.panelAction(id, { type: 'group', group })
          return [name, id]
        }),
      )
      const got: Record<string, unknown[]> = Object.fromEntries(Object.keys(ids).map((name) => [name, []]))
      for (const [name, id] of Object.entries(ids)) controller.link.subscribe(id, (message) => got[name].push(message))
      return { controller, ids, got }
    }

    it('日志发：同组的图表都收到，别的组的图、日志自己收不到；不管同步开关', () => {
      const { controller, ids, got } = setupShow()
      expect(controller.panelAction(ids.d, show)).toEqual({ ok: true })
      expect(got.a).toEqual([{ type: 'show', symbol: 'A@x', from: 1, to: 2 }])
      expect(got.b).toEqual(got.a)
      expect([got.c, got.d, got.e]).toEqual([[], [], []])
    })

    it('图表自己发：自己和同组的图收到', () => {
      const { controller, ids, got } = setupShow()
      expect(controller.panelAction(ids.a, show).ok).toBe(true)
      expect([got.a.length, got.b.length, got.c.length]).toEqual([1, 1, 0])
    })

    it('没联动的日志发：失败并说清先联动，谁也没收到', () => {
      const { controller, ids, got } = setupShow()
      const result = controller.panelAction(ids.e, show)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain('先联动')
      expect(Object.values(got).flat()).toEqual([])
    })

    it('起止不是数、起晚于止：拒绝', () => {
      const { controller, ids, got } = setupShow()
      expect(controller.panelAction(ids.d, { ...show, from: Number.NaN }).ok).toBe(false)
      expect(controller.panelAction(ids.d, { ...show, from: 3, to: 2 }).ok).toBe(false)
      expect(Object.values(got).flat()).toEqual([])
    })
  })

  it('指标实例：添加、隐藏、移除、清空；添加进「最近使用」，收藏跨工作区', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const layers = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config.layers
    const added = controller.panelAction(id, { type: 'addLayer', ref: 'cvd' })
    controller.panelAction(id, { type: 'addLayer', ref: 'vwap-twap' })
    expect(layers().map((layer) => layer.ref)).toEqual(['cvd', 'vwap-twap'])
    // 加图层的结果带新图层的 id，加完可以接着打开它的设置。
    expect(added).toEqual({ ok: true, id: layers()[0].id })
    controller.panelAction(id, { type: 'layer', id: layers()[0].id, hidden: true })
    expect(layers()[0].hidden).toBe(true)
    controller.panelAction(id, { type: 'layer', id: layers()[0].id, remove: true })
    expect(layers().map((layer) => layer.ref)).toEqual(['vwap-twap'])
    controller.panelAction(id, { type: 'clearLayers' })
    expect(layers()).toEqual([])
    expect(controller.store.state.prefs.indicatorRecents).toEqual(['vwap-twap', 'cvd'])
    controller.toggleIndicatorFavorite('cvd')
    expect(controller.store.state.prefs.indicatorFavorites).toEqual(['cvd'])
    // 磁带的提醒也是图层，但不是指标：不进「最近使用的指标」。
    const tape = controller.addWidget(workspaceId, 'p1', 'smartTape')!
    expect(controller.panelAction(tape, { type: 'addLayer', ref: 'alert' }).ok).toBe(true)
    expect(controller.store.state.prefs.indicatorRecents).toEqual(['vwap-twap', 'cvd'])
  })

  it('drawingTool：拿起的绘图工具只递给这一张图，不进存档；不认得的工具、没有绘图工具的面板返回原因（#697）', () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const peer = controller.addWidget(workspaceId, 'p2', 'chart')!
    controller.panelAction(chart, { type: 'group', group: 'A' })
    controller.panelAction(peer, { type: 'group', group: 'A' })
    const got: unknown[] = []
    const peerGot: unknown[] = []
    controller.link.subscribe(chart, (message) => got.push(message))
    controller.link.subscribe(peer, (message) => peerGot.push(message))
    const saved = storage.getItem(WORKSPACE_STORAGE_KEY)
    expect(controller.panelAction(chart, { type: 'drawingTool', tool: 'trend-line' })).toEqual({ ok: true })
    expect(controller.panelAction(chart, { type: 'drawingTool', tool: null })).toEqual({ ok: true })
    expect(got).toEqual([
      { type: 'drawingTool', tool: 'trend-line' },
      { type: 'drawingTool', tool: null },
    ])
    expect(peerGot).toEqual([])
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(saved)
    expect(controller.panelAction(chart, { type: 'drawingTool', tool: 'no-such-tool' })).toEqual({
      ok: false,
      message: '没有绘图工具 no-such-tool',
    })
    const tape = controller.addWidget(workspaceId, 'p1', 'smartTape')!
    expect(controller.panelAction(tape, { type: 'drawingTool', tool: 'trend-line' }).ok).toBe(false)
    expect(got).toHaveLength(2)
  })

  it('quickTrade：快捷买卖只递给这一张图、不进存档；不是图表的面板不收；Agent 不能发（只能给建议）', () => {
    const { storage, controller, workspaceId } = setup()
    const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
    const peer = controller.addWidget(workspaceId, 'p2', 'chart')!
    controller.panelAction(chart, { type: 'group', group: 'A' })
    controller.panelAction(peer, { type: 'group', group: 'A' })
    const got: unknown[] = []
    const peerGot: unknown[] = []
    controller.link.subscribe(chart, (message) => got.push(message))
    controller.link.subscribe(peer, (message) => peerGot.push(message))
    const saved = storage.getItem(WORKSPACE_STORAGE_KEY)
    expect(controller.panelAction(chart, { type: 'quickTrade', side: 'buy' })).toEqual({ ok: true })
    expect(got).toEqual([{ type: 'quickTrade', side: 'buy' }])
    expect(peerGot).toEqual([])
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(saved)
    expect(controller.panelAction(chart, { type: 'quickTrade', side: 'sell' }, { agent: 'claude' }).ok).toBe(false)
    const tape = controller.addWidget(workspaceId, 'p1', 'smartTape')!
    expect(controller.panelAction(tape, { type: 'quickTrade', side: 'buy' }).ok).toBe(false)
    expect(got).toHaveLength(1)
  })

  it('最近品种：面板换品种成功就记进个人偏好，最新的在前、不重复、最多 5 个；失败的与清空不记', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const recents = () => controller.store.state.prefs.recentSymbols
    for (const code of ['A', 'B', 'C', 'D', 'E', 'F'])
      expect(controller.panelAction(id, { type: 'symbol', symbol: `${code}USDT-PERP.SIM` })).toEqual({ ok: true })
    controller.panelAction(id, { type: 'symbol', symbol: 'CUSDT-PERP.SIM' })
    expect(recents()).toEqual([
      'CUSDT-PERP.SIM',
      'FUSDT-PERP.SIM',
      'EUSDT-PERP.SIM',
      'DUSDT-PERP.SIM',
      'BUSDT-PERP.SIM',
    ])
    expect(controller.panelAction(id, { type: 'symbol', symbol: 'bad' }).ok).toBe(false)
    controller.panelAction(id, { type: 'symbol', symbol: null })
    expect(recents()).toHaveLength(5)
    expect(recents()[0]).toBe('CUSDT-PERP.SIM')
    expect(createConsoleController(storage).store.state.prefs.recentSymbols).toEqual(recents())
  })

  it('命令搜索的「最近」：最新的在前、不重复、最多 8 项，跟着个人偏好存（#697）', () => {
    const { storage, controller } = setup()
    for (let n = 0; n < 10; n++) controller.rememberQuickSearch(`command:${n}`)
    controller.rememberQuickSearch('command:5')
    expect(controller.store.state.prefs.quickSearchRecents).toEqual([
      'command:5',
      'command:9',
      'command:8',
      'command:7',
      'command:6',
      'command:4',
      'command:3',
      'command:2',
    ])
    expect(createConsoleController(storage).store.state.prefs.quickSearchRecents).toHaveLength(8)
  })

  it('副图的折叠与先后走 panelAction：layer 的 collapsed、moveLayer；最大化存在设置 maximizedPane 里', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const config = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config
    controller.panelAction(id, { type: 'addLayer', ref: 'rsi' })
    controller.panelAction(id, { type: 'addLayer', ref: 'macd' })
    const [rsi, macd] = config().layers.map((layer) => layer.id)
    expect(controller.panelAction(id, { type: 'layer', id: rsi, collapsed: true }).ok).toBe(true)
    expect(config().layers[0].collapsed).toBe(true)
    expect(controller.panelAction(id, { type: 'moveLayer', id: macd, to: 0 }).ok).toBe(true)
    expect(config().layers.map((layer) => layer.ref)).toEqual(['macd', 'rsi'])
    expect(controller.panelAction(id, { type: 'moveLayer', id: 'gone', to: 0 })).toMatchObject({ ok: false })
    expect(controller.panelAction(id, { type: 'set', key: 'maximizedPane', value: macd }).ok).toBe(true)
    expect(config().settings.maximizedPane).toBe(macd)
    controller.panelAction(id, { type: 'layer', id: rsi, collapsed: false })
    expect('collapsed' in config().layers[1]).toBe(false)
  })

  it('加图层可以带参数（只存与默认值不同的项）；参数不合法的不加', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const layers = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config.layers
    expect(controller.panelAction(id, { type: 'addLayer', ref: 'rsi', params: { length: 21 } }).ok).toBe(true)
    expect(layers()[0].params).toEqual({ length: 21 })
    expect(
      controller.panelAction(id, { type: 'addLayer', ref: 'rsi', params: { length: [1] } as never }),
    ).toMatchObject({ ok: false, message: '参数不合法' })
    expect(layers()).toHaveLength(1)
  })

  it('指标模板（#699）：存下图上的指标与参数（不含比较品种），在另一张图上套用换掉原有指标；存进偏好，刷新后还在', () => {
    const { storage, controller, workspaceId } = setup()
    const source = controller.addWidget(workspaceId, 'p1', 'chart')!
    const target = controller.addWidget(workspaceId, 'p1', 'chart')!
    const widget = (id: string) =>
      controller.store.state.workspace.workspaces[0].layout.panes[0].widgets.find((item) => item.id === id)!
    controller.panelAction(source, { type: 'addLayer', ref: 'bollinger', params: { length: 30 } })
    controller.panelAction(source, { type: 'addLayer', ref: 'rsi' })
    controller.panelAction(source, { type: 'addLayer', ref: 'compare', params: { symbol: 'X' } })
    expect(
      controller.panelAction(source, { type: 'indicatorTemplate', op: 'save', name: ' 布林 + RSI ' }),
    ).toMatchObject({
      ok: true,
    })
    expect(controller.store.state.prefs.indicatorTemplates).toEqual([
      {
        name: '布林 + RSI',
        layers: [
          { ref: 'bollinger', hidden: false, params: { length: 30 } },
          { ref: 'rsi', hidden: false },
        ],
      },
    ])
    controller.panelAction(target, { type: 'addLayer', ref: 'macd' })
    controller.panelAction(target, { type: 'addLayer', ref: 'compare', params: { symbol: 'Y' } })
    expect(controller.panelAction(target, { type: 'indicatorTemplate', op: 'apply', name: '布林 + RSI' }).ok).toBe(true)
    const applied = widget(target).config.layers
    expect(applied.map((layer) => layer.ref)).toEqual(['compare', 'bollinger', 'rsi'])
    expect(applied[1].params).toEqual({ length: 30 })
    expect(new Set(applied.map((layer) => layer.id)).size).toBe(3)
    expect(applied.some((layer) => widget(source).config.layers.some((other) => other.id === layer.id))).toBe(false)

    const reloaded = createConsoleController(storage).store.state.prefs.indicatorTemplates
    expect(reloaded.map((item) => item.name)).toEqual(['布林 + RSI'])
    expect(controller.panelAction(target, { type: 'indicatorTemplate', op: 'apply', name: '没有' }).ok).toBe(false)
    const empty = controller.addWidget(workspaceId, 'p1', 'chart')!
    expect(controller.panelAction(empty, { type: 'indicatorTemplate', op: 'save', name: '空' })).toMatchObject({
      ok: false,
      message: '图上没有指标，没什么可存的',
    })
    expect(controller.panelAction(target, { type: 'indicatorTemplate', op: 'delete', name: '布林 + RSI' }).ok).toBe(
      true,
    )
    expect(controller.store.state.prefs.indicatorTemplates).toEqual([])
  })

  it('周期面板的偏好：折叠的节、自定义的周期存进偏好，刷新后还在；重复的不加，删掉就没了', () => {
    const { storage, controller } = setup()
    expect(controller.store.state.prefs.timeframeFolds).toEqual([])
    expect(controller.store.state.prefs.customIntervals).toEqual([])
    controller.toggleTimeframeFold('minutes')
    controller.toggleTimeframeFold('range')
    controller.toggleTimeframeFold('minutes')
    expect(controller.store.state.prefs.timeframeFolds).toEqual(['range'])
    controller.addCustomInterval('tick:37')
    controller.addCustomInterval('reversal:20/8')
    controller.addCustomInterval('tick:37')
    expect(controller.store.state.prefs.customIntervals).toEqual(['tick:37', 'reversal:20/8'])
    const reloaded = createConsoleController(storage).store.state.prefs
    expect(reloaded.timeframeFolds).toEqual(['range'])
    expect(reloaded.customIntervals).toEqual(['tick:37', 'reversal:20/8'])
    controller.removeCustomInterval('tick:37')
    controller.removeCustomInterval('nowhere')
    expect(controller.store.state.prefs.customIntervals).toEqual(['reversal:20/8'])
    expect(createConsoleController(storage).store.state.prefs.customIntervals).toEqual(['reversal:20/8'])
  })

  it('自定义的周期有个数上限，满了不再加', () => {
    const { controller } = setup()
    for (let size = 1; size <= MAX_CUSTOM_INTERVALS + 5; size++) controller.addCustomInterval(`tick:${size}`)
    expect(controller.store.state.prefs.customIntervals).toHaveLength(MAX_CUSTOM_INTERVALS)
    expect(controller.store.state.prefs.customIntervals.at(-1)).toBe(`tick:${MAX_CUSTOM_INTERVALS}`)
  })

  // 数据源都经本机服务（service: 开头）；服务没连上时存下来的也认。删掉的 binance-public（前端直连币安）、进程内的 sim 都不再认。
  it('数据源连接：不认识的来源不收', () => {
    const { controller } = setup()
    controller.setConnection('service:binance', false)
    expect(openSourceIds(controller.store.state.prefs.connections)).toEqual([])
    controller.setConnection('service:sim', true)
    controller.setConnection('sim', true)
    controller.setConnection('binance-public', true)
    controller.setConnection('nowhere', true)
    expect(openSourceIds(controller.store.state.prefs.connections)).toEqual(['service:sim'])
    controller.setConnection('service:sim', false)
    expect(openSourceIds(controller.store.state.prefs.connections)).toEqual([])
  })

  it('连接行情只打开公开行情那一条：断开的实盘账户、手动断开的标记、选中的账户都不动', () => {
    const { controller } = setup()
    const sent: string[] = []
    const off = { on: false, manual: true }
    const live = { ...newConnection({ id: 'c1', provider: 'okx', env: 'live' }), ...off }
    controller.receiveConnections([{ ...newPublicConnection('okx')!, ...off }, live])
    controller.setTradeAccount('paper-1')
    controller.setConnectionSender((action) => sent.push(`${action.type}:${action.type === 'add' ? '' : action.id}`))
    controller.setConnection('service:okx', true)
    expect(sent).toEqual(['setOn:okx-public'])
    expect(controller.store.state.prefs.connections.find((item) => item.id === 'c1')).toEqual(live)
    expect(controller.store.state.prefs.tradeAccount).toBe('paper-1')

    // 只存着账户、没有公开行情那一条：新建公开的，账户照样不碰
    controller.receiveConnections([live])
    controller.setConnection('service:okx', true)
    expect(controller.store.state.prefs.connections).toEqual([
      live,
      expect.objectContaining({ id: 'okx-public', on: true }),
    ])

    // 只能靠密钥连的提供方：不建空壳
    const count = controller.store.state.prefs.connections.length
    controller.setConnection('service:alpaca', true)
    expect(controller.store.state.prefs.connections).toHaveLength(count)
  })

  // #1688：连接列表在本机服务里；没连上服务时不改（不在浏览器里另存一份），改的动作交给发送口，浏览器存档里没有连接。
  it('连接列表不在浏览器存档里：改动交给发送口，没有发送口（没连服务）就不改', () => {
    const { storage, controller } = setup()
    const sent: string[] = []
    controller.setConnectionSender((action) => sent.push(action.type))
    controller.setConnection('service:sim', true)
    expect(sent).toEqual(['add', 'setOn'])
    expect(storage.getItem(PREFS_STORAGE_KEY) ?? '').not.toContain('connections')
    expect(openSourceIds(createConsoleController(storage).store.state.prefs.connections)).toEqual([])
    controller.setConnectionSender(null)
    expect(controller.connectionAction({ type: 'remove', id: 'sim' })).toMatchObject({ ok: false })
    expect(openSourceIds(controller.store.state.prefs.connections)).toEqual(['service:binance', 'service:sim'])
  })

  it('已保存的自动连接行：之后改别的偏好，不会把它重新算成已连接', () => {
    const { controller } = setup()
    controller.connectionAction({
      type: 'add',
      connection: {
        id: 'cabc',
        name: 'OKX 模拟盘',
        provider: 'okx',
        env: 'demo',
        autoConnect: true,
        fields: {},
        on: false,
        manual: false,
      },
    })
    const before = controller.store.state.prefs.connections.find((c) => c.id === 'cabc')
    expect(before?.on).toBe(false)
    controller.setConfirmAbove('100')
    expect(controller.store.state.prefs.connections.find((c) => c.id === 'cabc')?.on).toBe(false)
  })

  it('Agent 连接：存进偏好，刷新后还在；地址只留 origin，写错了不改', () => {
    const { storage, controller } = setup()
    expect(controller.store.state.prefs.agent).toEqual({
      connected: null,
      url: 'http://127.0.0.1:47331',
      credential: null,
    })
    controller.setAgent({ connected: 'openalice', url: 'http://localhost:47331/app', credential: null })
    expect(controller.store.state.prefs.agent).toEqual({
      connected: 'openalice',
      url: 'http://localhost:47331',
      credential: null,
    })
    expect(createConsoleController(storage).store.state.prefs.agent).toEqual({
      connected: 'openalice',
      url: 'http://localhost:47331',
      credential: null,
    })
    controller.setAgent({ connected: 'openalice', url: '不是地址', credential: null })
    expect(controller.store.state.prefs.agent.url).toBe('http://localhost:47331')
    controller.setAgent({ connected: null, url: 'http://localhost:47331', credential: null })
    expect(controller.store.state.prefs.agent.connected).toBeNull()
  })

  it('MCP 对话收件人：存名字与发放时刻，刷新后还在；收件人不齐的拒绝存（不把别的后端冲掉）', () => {
    const { storage, controller } = setup()
    controller.setAgent({
      connected: 'mcp',
      url: 'http://localhost:47331',
      credential: null,
      mcp: { name: 'claude-code', createdAt: 100 },
    })
    expect(controller.store.state.prefs.agent).toEqual({
      connected: 'mcp',
      url: 'http://localhost:47331',
      credential: null,
      mcp: { name: 'claude-code', createdAt: 100 },
    })
    expect(createConsoleController(storage).store.state.prefs.agent.mcp).toEqual({
      name: 'claude-code',
      createdAt: 100,
    })
    // 换发放时刻 = 令牌旋转：算换了收件人，存得进去。
    controller.setAgent({
      connected: 'mcp',
      url: 'http://localhost:47331',
      credential: null,
      mcp: { name: 'claude-code', createdAt: 200 },
    })
    expect(controller.store.state.prefs.agent.mcp?.createdAt).toBe(200)
    // 切到别的后端：收件人不再记着。
    controller.setAgent({ connected: 'builtin', url: 'http://localhost:47331', credential: null })
    expect(controller.store.state.prefs.agent).toMatchObject({ connected: 'builtin' })
    expect(controller.store.state.prefs.agent.mcp).toBeUndefined()
    // 收件人半截：不生效，原来的（别的后端）不动。
    controller.setAgent({
      connected: 'mcp',
      url: 'http://localhost:47331',
      credential: null,
      mcp: { name: 'claude-code', createdAt: 0 },
    })
    expect(controller.store.state.prefs.agent).toMatchObject({ connected: 'builtin' })
  })

  it('自选列表跟账户走：存进偏好、刷新后还在、所有工作区共用；Agent 走同一个入口并留日志', () => {
    const { storage, controller } = setup()
    expect(controller.store.state.prefs.watchlists).toEqual([
      { id: 'w-default', name: '自选', items: [], sort: null, autoName: { kind: 'default' } },
    ])
    const created = controller.watchlistAction({ type: 'create', name: '主力' })
    expect(created).toMatchObject({ ok: true, id: expect.stringMatching(/^w-/) })
    expect(
      controller.watchlistAction({ type: 'add', list: created.ok ? created.id! : '', symbols: ['SIM1USDT-PERP.SIM'] }),
    ).toEqual({ ok: true })
    const reloaded = createConsoleController(storage)
    expect(reloaded.store.state.prefs.watchlists.map((list) => [list.name, list.items.length])).toEqual([
      ['自选', 0],
      ['主力', 1],
    ])
    const api = connectTestAgent(reloaded)
    expect(api.watchlist({ type: 'delete', list: 'nope' })).toEqual({ ok: false, message: '列表不存在' })
    expect(api.watchlist({ type: 'rename', list: 'w-default', name: '观察' })).toEqual({ ok: true })
    expect(api.watchlists()[0].name).toBe('观察')
    expect(api.history().map((entry) => [entry.action.type, entry.result.ok])).toEqual([
      ['delete', false],
      ['rename', true],
    ])
    // 失败的修改不写存储。
    const before = storage.data.get(PREFS_STORAGE_KEY)
    reloaded.watchlistAction({ type: 'delete', list: 'nope' })
    expect(storage.data.get(PREFS_STORAGE_KEY)).toBe(before)
  })

  it('自选分组跟着列表存进偏好：加分组、拖进去、折叠，刷新后还在（#468）', () => {
    const { storage, controller } = setup()
    controller.watchlistAction({
      type: 'add',
      list: 'w-default',
      symbols: ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'X.SIM'],
    })
    const added = controller.watchlistAction({ type: 'addSection', list: 'w-default', name: '主力' })
    expect(added).toMatchObject({ ok: true, id: expect.stringMatching(/^w-/) })
    const section = added.ok ? added.id! : ''
    expect(
      controller.watchlistAction({
        type: 'place',
        list: 'w-default',
        symbols: ['SIM2USDT-PERP.SIM', 'SIM1USDT-PERP.SIM'],
        section,
      }),
    ).toEqual({ ok: true })
    controller.watchlistAction({ type: 'collapseSection', list: 'w-default', section, collapsed: true })
    const reloaded = createConsoleController(storage)
    // 加进列表时盖了加入时间与（目录里有价时的）加入价（#2168）：这里只看顺序、分组与折叠，戳单独看。
    const items = reloaded.store.state.prefs.watchlists[0].items
    expect(
      items.map((item) => (item.type === 'symbol' ? { ...item, addedAt: undefined, addedPrice: undefined } : item)),
    ).toEqual([
      { type: 'symbol', ref: 'X.SIM' },
      { type: 'section', id: section, name: '主力', collapsed: true },
      { type: 'symbol', ref: 'SIM1USDT-PERP.SIM' },
      { type: 'symbol', ref: 'SIM2USDT-PERP.SIM' },
    ])
    expect(items.flatMap((item) => (item.type === 'symbol' ? [item.addedAt] : []))).toEqual([
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    ])
  })

  it('加入价取实时行情的现价，不取品种目录里的价（A 股目录是上一个交易日的收盘，#2168 审查）', async () => {
    const ref = 'SIM1USDT-PERP.SIM'
    // 只冻住 Date：目录在 T0 取，加品种在六小时后，模拟行情的价按时刻算，两份价不一样。
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const { controller } = setup()
      controller.setConnection('service:sim', true)
      vi.setSystemTime(Date.UTC(2026, 10, 20, 2))
      loadDirectory(['service:sim'], true)
      await vi.waitFor(() => expect(currentDirectory().quotes.get(ref)).toBeDefined())
      const directoryPrice = currentDirectory().quotes.get(ref)!.last
      vi.setSystemTime(Date.UTC(2026, 10, 20, 8))
      const livePrice = await new Promise<number>((resolve) => {
        const stop = liveSourceFor(ref, ['service:sim'])!.subscribeQuotes([ref], (quotes) => {
          const last = quotes.get(ref)?.last
          if (last === undefined) return
          stop()
          resolve(last)
        })
      })
      expect(livePrice).not.toBe(directoryPrice)
      // 连上模拟行情时空列表会先填进主要品种（可能已经有它）：先去掉再加，加入时间就是这一刻。
      controller.watchlistAction({ type: 'remove', list: 'w-default', symbols: [ref] })
      controller.watchlistAction({ type: 'add', list: 'w-default', symbols: [ref] })
      const item = () =>
        controller.store.state.prefs.watchlists[0].items.find((entry) => entry.type === 'symbol' && entry.ref === ref)
      expect(item()).toMatchObject({ addedAt: Date.UTC(2026, 10, 20, 8) })
      await vi.waitFor(() => expect(item()).toMatchObject({ addedPrice: livePrice }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('加入价等组里每个品种都到了价才退订；一直不来的等满一分钟退；工作区卸载时也退（#2180 复审）', () => {
    const [a, b] = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM']
    vi.useFakeTimers()
    try {
      const { controller } = setup()
      controller.setConnection('service:sim', true)
      const source = liveSourceFor(a, ['service:sim'])!
      expect(liveSourceFor(b, ['service:sim'])).toBe(source)
      const pushes: ((quotes: ReadonlyMap<string, Quote24h>) => void)[] = []
      const stop = vi.fn()
      const spy = vi.spyOn(source, 'subscribeQuotes').mockImplementation((_refs, onQuotes) => {
        pushes.push(onQuotes)
        return stop
      })
      const quote = (last: number): Quote24h => ({ last, changePercent: 0, quoteVolume: 0 })
      const item = (ref: string) =>
        controller.store.state.prefs.watchlists[0].items.find((entry) => entry.type === 'symbol' && entry.ref === ref)
      controller.watchlistAction({ type: 'remove', list: 'w-default', symbols: [a, b] })
      controller.watchlistAction({ type: 'add', list: 'w-default', symbols: [a, b] })
      expect(pushes).toHaveLength(1)
      // 第一批只有 a（分批取价、b 那批失败）：a 有价，b 还等着，不退订。
      pushes[0](new Map([[a, quote(100)]]))
      expect(item(a)).toMatchObject({ addedPrice: 100 })
      expect(item(b)).not.toHaveProperty('addedPrice')
      expect(stop).not.toHaveBeenCalled()
      // 价是 0 的不算到了（停牌）
      pushes[0](new Map([[b, quote(0)]]))
      expect(stop).not.toHaveBeenCalled()
      pushes[0](new Map([[b, quote(7)]]))
      expect(item(b)).toMatchObject({ addedPrice: 7 })
      expect(stop).toHaveBeenCalledTimes(1)

      // 一直不推的：等满一分钟退订
      controller.watchlistAction({ type: 'remove', list: 'w-default', symbols: [a] })
      controller.watchlistAction({ type: 'add', list: 'w-default', symbols: [a] })
      vi.advanceTimersByTime(59_999)
      expect(stop).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1)
      expect(stop).toHaveBeenCalledTimes(2)

      // 还在等的时候工作区卸载：退订
      controller.watchlistAction({ type: 'remove', list: 'w-default', symbols: [a] })
      controller.watchlistAction({ type: 'add', list: 'w-default', symbols: [a] })
      controller.dispose()
      expect(stop).toHaveBeenCalledTimes(3)
      vi.advanceTimersByTime(60_000)
      expect(stop).toHaveBeenCalledTimes(3)
      spy.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('品种收藏跟账户走：存进偏好、刷新后还在；Agent 走同一个入口并记日志；别处改了这边收到存储事件就换成存储里的', () => {
    const { storage, controller } = setup()
    expect(controller.store.state.prefs.symbolFavorites).toEqual([])
    expect(controller.symbolFavoriteAction({ type: 'toggle', base: 'BTC' }).ok).toBe(true)
    expect(createConsoleController(storage).store.state.prefs.symbolFavorites).toEqual(['BTC'])
    const api = connectTestAgent(controller)
    expect(api.symbolFavorite({ type: 'set', base: 'ETH', on: true })).toMatchObject({ ok: true })
    expect(api.symbolFavorites()).toEqual(['BTC', 'ETH'])
    expect(api.symbolFavorite({ type: 'toggle', base: '' }).ok).toBe(false)
    expect(api.history().map((entry) => [entry.action.type, entry.result.ok])).toEqual([
      ['set', true],
      ['toggle', false],
    ])
    // 失败的、没变化的修改不写存储。
    const before = storage.data.get(PREFS_STORAGE_KEY)
    controller.symbolFavoriteAction({ type: 'set', base: 'BTC', on: true })
    controller.symbolFavoriteAction({ type: 'toggle', base: '' })
    expect(storage.data.get(PREFS_STORAGE_KEY)).toBe(before)
    // 别的标签页刚收藏：这里再收藏不会把它盖掉。
    createConsoleController(storage).symbolFavoriteAction({ type: 'toggle', base: 'SOL' })
    controller.symbolFavoriteAction({ type: 'toggle', base: 'DOGE' })
    expect(createConsoleController(storage).store.state.prefs.symbolFavorites).toEqual(['BTC', 'ETH', 'SOL', 'DOGE'])
  })

  it('目标组合跟账户走（决策记录 0022）：账户的币种来自台账；存进偏好、刷新后还在；失败的修改不写存储；旧偏好没有这一项读成空', async () => {
    const storage = memory()
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
    await ledger.ready
    const controller = createConsoleController(storage, ledger)
    expect(controller.store.state.prefs.targets).toEqual([])
    const usdt = controller.ledgerAction({ type: 'account.create', name: '主', currency: 'USDT' }) as { id: string }
    const cny = controller.ledgerAction({ type: 'account.create', name: '人民币', currency: 'CNY' }) as { id: string }
    expect(controller.targetAction({ type: 'create', name: '混币种', accountIds: [usdt.id, cny.id] }).ok).toBe(false)
    expect(controller.targetAction({ type: 'create', name: 'x', accountIds: ['不存在'] }).ok).toBe(false)
    const created = controller.targetAction({ type: 'create', name: '核心', accountIds: [usdt.id] })
    expect(created).toMatchObject({ ok: true, id: expect.stringMatching(/^t-/) })
    const id = (created as { id: string }).id
    expect(controller.targetAction({ type: 'setItem', id, instrument: 'X@s', value: '40' }).ok).toBe(true)
    const reloaded = createConsoleController(storage)
    expect(reloaded.store.state.prefs.targets).toMatchObject([
      { name: '核心', currency: 'USDT', items: [{ value: '40' }] },
    ])
    const before = storage.data.get(PREFS_STORAGE_KEY)
    expect(controller.targetAction({ type: 'setItem', id, instrument: 'Y@s', value: '70' }).ok).toBe(false)
    expect(storage.data.get(PREFS_STORAGE_KEY)).toBe(before)
    // 别的标签页刚建了一个（直接写存储模拟）：这里再改不会把它盖掉
    const prefs = JSON.parse(storage.data.get(PREFS_STORAGE_KEY)!) as { targets: Record<string, unknown>[] }
    prefs.targets.push({ ...prefs.targets[0], id: 't-other', name: '另一个' })
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
    controller.targetAction({ type: 'rename', id, name: '核心二' })
    expect(createConsoleController(storage).store.state.prefs.targets.map((target) => target.name)).toEqual([
      '核心二',
      '另一个',
    ])
    // 旧偏好里没有 targets
    const old = memory()
    old.setItem(PREFS_STORAGE_KEY, JSON.stringify({ indicatorFavorites: ['x'] }))
    expect(createConsoleController(old).store.state.prefs.targets).toEqual([])
  })

  it('价格提醒的修改发给本机服务，不存进个人偏好；Agent 走同一个入口；连不上回那句话', async () => {
    const fake = createFakeAlertService()
    vi.spyOn(monitorClient, 'act').mockImplementation(fake.act)
    vi.spyOn(monitorClient, 'alerts').mockImplementation(fake.read)
    const { storage, controller } = setup()
    const api = connectTestAgent(controller)
    const created = await api.alert({ type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 100 })
    expect(created).toMatchObject({ ok: true, id: expect.stringMatching(/^x-/) })
    expect(fake.book.alerts).toHaveLength(1)
    // 写完镜像立刻跟上（界面不等下一次轮询）。
    expect(alertMirror.get().book.alerts.map((item) => item.id)).toEqual([created.ok ? created.id : ''])
    // 个人偏好里没有告警簿。
    expect(storage.getItem(PREFS_STORAGE_KEY) ?? '').not.toContain('"alerts"')
    expect(await api.alert({ type: 'resume', id: 'nope' })).toEqual({ ok: false, message: '提醒不存在' })
    expect(api.history().map((entry) => entry.action.type)).toEqual(['create', 'resume'])
    fake.down = true
    expect(await controller.alertAction({ type: 'delete', id: 'x-1' })).toEqual({
      ok: false,
      message: '告警由本机服务判断，现在连不上',
    })
    expect(fake.book.alerts).toHaveLength(1)
    // 旧存档里的 alerts 字段读档时忽略（不迁移、不保留兼容）。
    const old = memory()
    old.setItem(PREFS_STORAGE_KEY, JSON.stringify({ alerts: { alerts: [{ id: 'old' }], log: [] } }))
    expect(createConsoleController(old).store.state.prefs).not.toHaveProperty('alerts')
  })

  it('服务没有这个品种的行情源：建告警时回服务的话，不建', async () => {
    const fake = createFakeAlertService()
    fake.unserved.add('NOPE.SIM')
    vi.spyOn(monitorClient, 'act').mockImplementation(fake.act)
    vi.spyOn(monitorClient, 'alerts').mockImplementation(fake.read)
    const { controller } = setup()
    expect(await controller.alertAction({ type: 'create', symbol: 'NOPE.SIM', condition: 'above', price: 1 })).toEqual({
      ok: false,
      message: '本机服务没有这个品种的行情源，没法判断',
    })
    expect(fake.book.alerts).toEqual([])
  })

  it('别的标签页改了个人偏好：收到后换成存储里的那份', () => {
    const { storage, controller } = setup()
    const other = createConsoleController(storage)
    other.watchlistAction({ type: 'create', name: '别处建的' })
    expect(controller.store.state.prefs.watchlists).toHaveLength(1)
    controller.receivePrefs()
    expect(controller.store.state.prefs.watchlists.map((list) => list.name)).toEqual(['自选', '别处建的'])
  })

  it('提示音的总音量与静音存进个人偏好：刷新后还在，坏值用默认，从存储现读再改', () => {
    const { storage, controller } = setup()
    expect(controller.store.state.prefs.sound).toEqual({ muted: false, volume: 70, set: 'wood' })
    controller.setSound({ volume: 140.6 })
    expect(createConsoleController(storage).store.state.prefs.sound).toEqual({ muted: false, volume: 100, set: 'wood' })
    // 只换套装也存得下。
    controller.setSound({ set: 'jazz' })
    expect(createConsoleController(storage).store.state.prefs.sound.set).toBe('jazz')
    // 别的标签页刚静音：这里改音量不会把静音盖掉。
    createConsoleController(storage).setSound({ muted: true })
    controller.setSound({ volume: 30 })
    expect(controller.store.state.prefs.sound).toEqual({ muted: true, volume: 30, set: 'jazz' })
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ sound: { muted: 'yes', volume: 'loud', set: 'harp' } }))
    expect(createConsoleController(storage).store.state.prefs.sound).toEqual({ muted: false, volume: 70, set: 'wood' })
  })

  it('逐事件的提示音（#744）：存进个人偏好，刷新后还在；改一个事件不盖掉别的标签页刚改的另一个；不能选的音不改', () => {
    const { storage, controller } = setup()
    expect(controller.store.state.prefs.soundEvents.sourceDown).toEqual({ on: true, sound: 'follow' })
    controller.setSoundEvent('sourceDown', { on: false })
    createConsoleController(storage).setSoundEvent('priceAlert', { sound: 'tick-high' })
    controller.setSoundEvent('sourceUp', { sound: 'alert' })
    controller.setSoundEvent('sourceUp', { sound: 'own' as never })
    const reloaded = createConsoleController(storage).store.state.prefs.soundEvents
    expect([reloaded.sourceDown, reloaded.priceAlert, reloaded.sourceUp]).toEqual([
      { on: false, sound: 'follow' },
      { on: true, sound: 'tick-high' },
      { on: true, sound: 'alert' },
    ])
  })

  it('换套装不动单独换过的事件；「全部跟随套装」清掉单独换的，开关和导入过的文件留着', () => {
    const { storage, controller } = setup()
    const file = { name: 'ding.wav', rev: 1 }
    controller.setSoundEvent('sourceDown', { sound: 'metal', on: false })
    controller.setSoundEvent('priceAlert', { sound: 'mine', file })
    controller.setSound({ set: 'neon' })
    const reload = () => createConsoleController(storage).store.state.prefs.soundEvents
    expect([reload().sourceDown, reload().priceAlert]).toEqual([
      { on: false, sound: 'metal' },
      { on: true, sound: 'mine', file },
    ])
    controller.followSoundSet()
    expect([reload().sourceDown, reload().priceAlert]).toEqual([
      { on: false, sound: 'follow' },
      { on: true, sound: 'follow', file },
    ])
  })

  it('提醒设置：存进个人偏好，改一项不盖掉别的标签页刚改的另一项', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    createConsoleController(storage).setAlertPrefs({ autoHide: false })
    controller.setAlertPrefs({ lineColor: '#123456' })
    expect(createConsoleController(storage).store.state.prefs.alertPrefs).toMatchObject({
      autoHide: false,
      lineColor: '#123456',
    })
  })

  it('确认门槛：默认空（不确认）、存进个人偏好（跨标签页现读）、存档里不是字符串的当空', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.confirmAbove).toBe('')
    controller.setConfirmAbove(' 1000 ')
    expect(controller.store.state.prefs.confirmAbove).toBe('1000')
    expect(createConsoleController(storage).store.state.prefs.confirmAbove).toBe('1000')
    controller.setConfirmAbove('')
    expect(createConsoleController(storage).store.state.prefs.confirmAbove).toBe('')
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ confirmAbove: 5 }))
    expect(createConsoleController(storage).store.state.prefs.confirmAbove).toBe('')
  })

  it('查看账户在已有、新建、重置与重开的工作区一致，不改变交易账户或页签', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const accounts = (host: typeof controller) =>
      host.store.state.workspace.workspaces.flatMap((workspace) =>
        workspace.layout.panes.flatMap((pane) => pane.widgets.filter((item) => item.kind === 'accounts')),
      )
    const first = accounts(controller)[0]
    controller.setTradeAccount('trade-only')
    expect(accounts(controller)[0].config.settings.account).toBe('trade-only')
    expect(controller.store.state.prefs.viewAccount).toBe('trade-only')
    controller.panelAction(first.id, { type: 'set', key: 'accountTab', value: 'journal' })
    controller.panelAction(first.id, { type: 'set', key: 'instrument', value: 'BTCUSDT-PERP.BINANCE' })
    const other = controller.createWorkspaceFromTemplate('other', 'monitor')!
    const second = accounts(controller)[1]
    expect(controller.panelAction(second.id, { type: 'set', key: 'account', value: 'view-only' })).toEqual({ ok: true })
    controller.activateWorkspace(controller.store.state.workspace.workspaces[0].id)
    expect(accounts(controller)[0].config.settings).toEqual({ accountTab: 'journal', account: 'view-only' })
    expect(controller.resetLayout(other).ok).toBe(true)
    controller.createWorkspaceFromTemplate('third', 'monitor')
    expect(accounts(controller).map((item) => item.config.settings.account)).toEqual(Array(3).fill('view-only'))
    const reopened = createConsoleController(storage)
    expect(accounts(reopened).map((item) => item.config.settings.account)).toEqual(Array(3).fill('view-only'))
    expect(reopened.store.state.prefs.tradeAccount).toBe('trade-only')
    expect(reopened.store.state.prefs.viewAccount).toBe('view-only')
    // 跨标签页只收到偏好变化时也同步；查看选择不进入单个面板的撤销。
    const last = accounts(reopened)[2]
    const archive = storage.getItem(WORKSPACE_STORAGE_KEY)
    reopened.panelAction(last.id, { type: 'set', key: 'account', value: 'another' })
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(archive)
    const selected = reopened.store.state
    reopened.panelAction(last.id, { type: 'set', key: 'account', value: 'another' })
    expect(reopened.store.state).toBe(selected)
    controller.receivePrefs()
    expect(accounts(controller).map((item) => item.config.settings.account)).toEqual(Array(3).fill('another'))
    expect(controller.store.state.prefs.tradeAccount).toBe('trade-only')
    expect(reopened.panelAction(last.id, { type: 'undo' }).ok).toBe(false)
  })

  it('没有全局查看偏好的旧存档只继承当前工作区的明确选择，打开不写回', () => {
    const storage = memory()
    const state = initialWorkspaceState()
    const original = state.workspaces[0]
    const first = original.layout.panes.flatMap((pane) => pane.widgets).find((item) => item.kind === 'accounts')!
    first.config.settings.account = 'old-first'
    const other = structuredClone(original)
    other.id = 'old-active'
    const second = other.layout.panes.flatMap((pane) => pane.widgets).find((item) => item.kind === 'accounts')!
    second.config.settings.account = 'old-second'
    state.workspaces.push(other)
    state.activeWorkspaceId = other.id
    const raw = serializeWorkspaceState(state)
    storage.setItem(WORKSPACE_STORAGE_KEY, raw)
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.viewAccount).toBe('old-second')
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(raw)
    controller.activateWorkspace(original.id)
    const current = controller
      .activeWorkspace()
      .layout.panes.flatMap((pane) => pane.widgets)
      .find((item) => item.kind === 'accounts')
    expect(current?.config.settings.account).toBe('old-second')
  })

  it('当前交易账户（#1702）：下单面板与盘口共用，存进个人偏好（跨标签页现读）、存档里不是字符串的当没选', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.tradeAccount).toBe('')
    controller.setTradeAccount('acct-2')
    expect(controller.store.state.prefs.tradeAccount).toBe('acct-2')
    expect(createConsoleController(storage).store.state.prefs.tradeAccount).toBe('acct-2')
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ tradeAccount: 7 }))
    expect(createConsoleController(storage).store.state.prefs.tradeAccount).toBe('')
  })

  it('显示时区：默认本地（用户 2026-10-17 定的）、存进个人偏好（跨标签页现读）、不认识的名字不改、存档里不认识的当本地', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.displayZone).toBe('local')
    controller.setDisplayZone('Asia/Shanghai')
    expect(controller.store.state.prefs.displayZone).toBe('Asia/Shanghai')
    expect(createConsoleController(storage).store.state.prefs.displayZone).toBe('Asia/Shanghai')
    controller.setDisplayZone('Mars/Olympus')
    expect(controller.store.state.prefs.displayZone).toBe('Asia/Shanghai')
    controller.setDisplayZone('Etc/UTC')
    expect(controller.store.state.prefs.displayZone).toBe('utc')
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ displayZone: 'Mars/Olympus' }))
    expect(createConsoleController(storage).store.state.prefs.displayZone).toBe('local')
    // 旧存档里没有这一项：直接用默认，不写迁移
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ confirmAbove: '5' }))
    expect(createConsoleController(storage).store.state.prefs.displayZone).toBe('local')
  })

  it('快捷键：改过的存进个人偏好（跨标签页现读）、恢复默认不留这一项、全部恢复清空、存档里认不出的丢掉', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.hotkeys).toEqual({})
    controller.setHotkey('chart.resetView', ['Alt+Y'])
    controller.setHotkey('tape.clear', [])
    expect(createConsoleController(storage).store.state.prefs.hotkeys).toEqual({
      'chart.resetView': ['Alt+Y'],
      'tape.clear': [],
    })
    controller.setHotkey('chart.resetView', null)
    expect(createConsoleController(storage).store.state.prefs.hotkeys).toEqual({ 'tape.clear': [] })
    controller.resetHotkeys()
    expect(createConsoleController(storage).store.state.prefs.hotkeys).toEqual({})
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ hotkeys: { 'no.such': ['Alt+Q'], 'chart.goToDate': 'Alt+G' } }))
    expect(createConsoleController(storage).store.state.prefs.hotkeys).toEqual({})
  })

  it('用户改过的译文：只存改过的几条（跨标签页现读）、删到空去掉那种语言、存档里没有这一项就是空（不写迁移）', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.translations).toEqual({})
    controller.setTranslation('en', 'study.rsi.title', 'Relative Strength Index')
    controller.setTranslation('en', 'abc123', 'Custom')
    controller.setTranslation('ja', 'abc123', 'カスタム')
    expect(createConsoleController(storage).store.state.prefs.translations).toEqual({
      en: { 'study.rsi.title': 'Relative Strength Index', abc123: 'Custom' },
      ja: { abc123: 'カスタム' },
    })
    controller.setTranslation('ja', 'abc123', null)
    controller.setTranslation('en', 'abc123', '')
    expect(createConsoleController(storage).store.state.prefs.translations).toEqual({
      en: { 'study.rsi.title': 'Relative Strength Index' },
    })
    controller.setTranslation('bad tag', 'x', 'y')
    expect(Object.keys(createConsoleController(storage).store.state.prefs.translations)).toEqual(['en'])
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ language: 'en' }))
    expect(createConsoleController(storage).store.state.prefs.translations).toEqual({})
  })

  it('批量改译文：一次存完；「还原为内置」是把那一条覆盖删掉，别的条目不动；超出上限的计数', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.setTranslations('en', { a: 'A', b: 'B' })).toEqual({ rejected: 0, tooLong: 0 })
    controller.setTranslations('en', { a: null })
    expect(createConsoleController(storage).store.state.prefs.translations).toEqual({ en: { b: 'B' } })
    const many = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`k${i}`, 'v']))
    expect(controller.setTranslations('en', many).rejected).toBe(101)
    expect(controller.setTranslations('en', { long: 'x'.repeat(2001) })).toEqual({ rejected: 0, tooLong: 1 })
  })

  it('检查模式：默认关，存档跨标签页现读；关掉时正用着 x-ids 的回「跟随系统」；存档里没有这一项就是关（不写迁移）', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.inspect).toBe(false)
    controller.setInspect(true)
    controller.setLanguage('x-ids')
    expect(createConsoleController(storage).store.state.prefs).toMatchObject({ inspect: true, language: 'x-ids' })
    controller.setInspect(false)
    expect(createConsoleController(storage).store.state.prefs).toMatchObject({ inspect: false, language: 'system' })
    controller.setLanguage('en')
    controller.setInspect(true)
    controller.setInspect(false)
    expect(controller.store.state.prefs.language).toBe('en') // 用的不是 x-ids 就不动
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ language: 'en' }))
    expect(createConsoleController(storage).store.state.prefs.inspect).toBe(false)
  })

  it('翻译开关：默认三项全开，各管各的，跨标签页现读；存档里没有这一项就是全开（不写迁移）', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.translate).toEqual({ interface: true, tooltip: true, newdata: true })
    controller.setTranslate('tooltip', false)
    expect(createConsoleController(storage).store.state.prefs.translate).toEqual({
      interface: true,
      tooltip: false,
      newdata: true,
    })
    controller.setTranslate('newdata', false)
    controller.setTranslate('tooltip', true)
    expect(createConsoleController(storage).store.state.prefs.translate).toEqual({
      interface: true,
      tooltip: true,
      newdata: false,
    })
    storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ language: 'en' }))
    expect(createConsoleController(storage).store.state.prefs.translate).toEqual({
      interface: true,
      tooltip: true,
      newdata: true,
    })
  })

  it('Agent 回复语言：默认跟随界面，认识的值才存', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(controller.store.state.prefs.agentReplyLanguage).toBe('follow')
    controller.setAgentReplyLanguage('en')
    expect(createConsoleController(storage).store.state.prefs.agentReplyLanguage).toBe('en')
    controller.setAgentReplyLanguage('fr' as never)
    expect(controller.store.state.prefs.agentReplyLanguage).toBe('en')
  })

  it('设置栏「恢复本节默认」只清这一节的覆盖项', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.panelAction(id, { type: 'set', key: 'grid', value: 'none' })
    controller.panelAction(id, { type: 'set', key: 'timezone', value: 'utc' })
    controller.panelAction(id, { type: 'resetTab', tab: 'style' })
    expect(controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config.settings).toEqual({
      timezone: 'utc',
    })
  })

  it('设置栏：一次只开一个面板的；入口 toggle 开关，目标不同就切页，右键「设置…」不把人拉回第一页；不存档', () => {
    const { storage, controller, workspaceId } = setup()
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p1', 'watchlist')!
    const dock = () => controller.store.state.settingsDock
    expect(dock()).toBeNull()
    expect(controller.panelAction(a, { type: 'settings', target: '', toggle: true })).toEqual({ ok: true })
    expect(dock()).toMatchObject({ widgetId: a, target: '' })
    // 看着「价格轴」时，不带目标的「打开」保持原样；带目标的 toggle 落在别的页就是切过去，落在同一页才是关。
    controller.panelAction(a, { type: 'settings', target: 'priceAxis' })
    expect(dock()).toMatchObject({ widgetId: a, target: 'priceAxis' })
    controller.panelAction(a, { type: 'settings', target: '' })
    expect(dock()).toMatchObject({ widgetId: a, target: 'priceAxis' })
    controller.panelAction(a, { type: 'settings', target: 'style', toggle: true })
    expect(dock()).toMatchObject({ widgetId: a, target: 'style' })
    controller.panelAction(a, { type: 'settings', target: 'style', toggle: true })
    expect(dock()).toBeNull()
    // 另一个面板开栏，上一个的就关了；关别人的栏不影响正开着的。
    controller.panelAction(a, { type: 'settings', target: '' })
    controller.panelAction(b, { type: 'settings', target: '' })
    expect(dock()?.widgetId).toBe(b)
    controller.panelAction(a, { type: 'settings', target: null })
    expect(dock()?.widgetId).toBe(b)
    controller.panelAction(b, { type: 'settings', target: null })
    expect(dock()).toBeNull()
    // 开关栏不是存档的内容：工作区没写盘。
    expect(createConsoleController(storage).store.state.settingsDock).toBeNull()
  })

  it('设置栏「撤销本次修改」：打开时记快照，改两项加一个指标后一次换回；栏开着；换页不重记；关了再开重记；栏关着失败（#1832）', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const config = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config
    controller.panelAction(id, { type: 'set', key: 'grid', value: 'horizontal' })
    expect(controller.panelAction(id, { type: 'settingsRevert' }).ok).toBe(false)
    controller.panelAction(id, { type: 'settings', target: '' })
    const opened = config()
    controller.panelAction(id, { type: 'set', key: 'timezone', value: 'utc' })
    controller.panelAction(id, { type: 'set', key: 'grid', value: 'vertical' })
    controller.panelAction(id, { type: 'addLayer', ref: 'rsi' })
    expect(config().layers).toHaveLength(1)
    // 换页、换对象不清快照。
    controller.panelAction(id, { type: 'settings', target: 'style' })
    expect(controller.panelAction(id, { type: 'settingsRevert' })).toEqual({ ok: true })
    expect(config()).toEqual(opened)
    expect(config().settings).toEqual({ grid: 'horizontal' })
    expect(controller.store.state.settingsDock).toMatchObject({ widgetId: id, target: 'style' })
    // 关了再开：新的快照，之前的改动退不回了。
    controller.panelAction(id, { type: 'set', key: 'timezone', value: 'utc' })
    controller.panelAction(id, { type: 'settings', target: null })
    controller.panelAction(id, { type: 'settings', target: '' })
    controller.panelAction(id, { type: 'settingsRevert' })
    expect(config().settings).toEqual({ grid: 'horizontal', timezone: 'utc' })
  })

  it('设置栏宽度：夹进范围、存在面板上跟着存档走；存档里旧范围的宽度照收（读时夹），非正数才当坏数据', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const widget = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0]
    expect(widget().dockWidth).toBeUndefined()
    expect(controller.panelAction(id, { type: 'settingsWidth', width: 340 })).toEqual({ ok: true })
    expect(widget().dockWidth).toBe(340)
    controller.panelAction(id, { type: 'settingsWidth', width: 9999 })
    expect(widget().dockWidth).toBe(DOCK_WIDTH_MAX)
    controller.panelAction(id, { type: 'settingsWidth', width: 10 })
    expect(widget().dockWidth).toBe(DOCK_WIDTH_MIN)
    expect(controller.panelAction(id, { type: 'settingsWidth', width: Number.NaN }).ok).toBe(false)
    expect(
      createConsoleController(storage).store.state.workspace.workspaces[0].layout.panes[0].widgets[0].dockWidth,
    ).toBe(DOCK_WIDTH_MIN)
    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY)!)
    // #1832 前最小是 240：旧存档里拖窄过的面板不能让整个工作区读不出来（显示时由 DockLayout 夹到 320）
    saved.workspaces[0].layout.panes[0].widgets[0].dockWidth = 240
    expect(decodeWorkspaceState(JSON.stringify(saved))).not.toBeNull()
    saved.workspaces[0].layout.panes[0].widgets[0].dockWidth = 0
    expect(decodeWorkspaceState(JSON.stringify(saved))).toBeNull()
  })

  it('绘图按品种存进面板（#694）：换回品种还在，重开应用还在；空的清掉，太大的不收，坏存档读不出来', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const widget = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0]
    const line = {
      id: 'dw_1',
      kind: 'trend-line',
      points: [
        { time: 1, price: 10 },
        { time: 2, price: 11 },
      ],
      style: { color: '#ff0000', lineWidth: 1, lineStyle: 'solid' },
    } as unknown as Drawing
    expect(controller.panelAction(id, { type: 'drawings', symbol: 'AAA', drawings: [line] })).toEqual({ ok: true })
    controller.panelAction(id, { type: 'drawings', symbol: 'BBB', drawings: [{ ...line, id: 'dw_2' }] })
    expect(Object.keys(widget().drawings!)).toEqual(['AAA', 'BBB'])
    expect(
      createConsoleController(storage).store.state.workspace.workspaces[0].layout.panes[0].widgets[0].drawings?.AAA,
    ).toEqual([line])
    controller.panelAction(id, { type: 'drawings', symbol: 'BBB', drawings: [] })
    expect(Object.keys(widget().drawings!)).toEqual(['AAA'])
    controller.panelAction(id, { type: 'drawings', symbol: 'AAA', drawings: [] })
    expect(widget().drawings).toBeUndefined()
    const huge = Array.from({ length: 3000 }, (_, index) => ({ ...line, id: `dw_${index}` }))
    expect(controller.panelAction(id, { type: 'drawings', symbol: 'AAA', drawings: huge }).ok).toBe(false)
    expect(controller.panelAction(id, { type: 'drawings', symbol: '', drawings: [line] }).ok).toBe(false)
    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY)!)
    saved.workspaces[0].layout.panes[0].widgets[0].drawings = { AAA: 'x' }
    expect(decodeWorkspaceState(JSON.stringify(saved))).toBeNull()
  })

  it('同步绘图（#694）：布局内同步把同工作区的图合成一份、改一张别的跟着变；全局同步跨工作区；关掉各留一份；存档往返', () => {
    const { storage, controller, workspaceId } = setup()
    const a = controller.addWidget(workspaceId, 'p1', 'chart')!
    const b = controller.addWidget(workspaceId, 'p2', 'chart')!
    const list = (id: string) =>
      controller.store.state.workspace.workspaces
        .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
        .find((widget) => widget.id === id)?.drawings
    const line = (id: string) =>
      ({
        id,
        kind: 'trend-line',
        points: [
          { time: 1, price: 10 },
          { time: 2, price: 11 },
        ],
        style: { color: '#ff0000', lineWidth: 1, lineStyle: 'solid' },
      }) as unknown as Drawing

    // 不同步：各存各的
    controller.panelAction(a, { type: 'drawings', symbol: 'AAA', drawings: [line('dw_a')] })
    controller.panelAction(b, { type: 'drawings', symbol: 'AAA', drawings: [line('dw_b')] })
    expect(list(a)?.AAA.map((d) => d.id)).toEqual(['dw_a'])
    expect(list(b)?.AAA.map((d) => d.id)).toEqual(['dw_b'])

    // 打开布局内同步：两张合成一份，不丢
    expect(controller.panelAction(a, { type: 'drawingSync', mode: 'layout' })).toEqual({ ok: true })
    expect(list(a)?.AAA.map((d) => d.id)).toEqual(['dw_a', 'dw_b'])
    expect(list(b)?.AAA.map((d) => d.id)).toEqual(['dw_a', 'dw_b'])
    // 一张上改，另一张跟着变（没开过的品种也带上）
    controller.panelAction(b, { type: 'drawings', symbol: 'BBB', drawings: [line('dw_c')] })
    expect(list(a)?.BBB.map((d) => d.id)).toEqual(['dw_c'])
    controller.panelAction(a, { type: 'drawings', symbol: 'AAA', drawings: [] })
    expect(list(b)?.AAA).toBeUndefined()
    expect(createConsoleController(storage).store.state.workspace.workspaces[0].drawingSync).toBe('layout')

    // 全局同步：另一个工作区也开了全局，它的图跟着收到；本工作区没开全局的不算
    expect(controller.createWorkspace('ws-2')).toBe('ws-2')
    const c = controller.addWidget('ws-2', 'p1', 'chart')!
    controller.panelAction(c, { type: 'drawings', symbol: 'AAA', drawings: [line('dw_x')] })
    expect(controller.panelAction(c, { type: 'drawingSync', mode: 'global' })).toEqual({ ok: true })
    controller.panelAction(c, { type: 'drawings', symbol: 'AAA', drawings: [line('dw_x'), line('dw_y')] })
    expect(list(a)?.AAA).toBeUndefined()
    controller.panelAction(a, { type: 'drawingSync', mode: 'global' })
    expect(list(a)?.AAA.map((d) => d.id)).toEqual(['dw_x', 'dw_y'])
    expect(list(b)?.BBB.map((d) => d.id)).toEqual(['dw_c'])
    expect(list(c)?.BBB.map((d) => d.id)).toEqual(['dw_c'])

    // 关掉：各留各的，之后不再互相带
    controller.panelAction(a, { type: 'drawingSync', mode: 'off' })
    expect(controller.store.state.workspace.workspaces[0].drawingSync).toBeUndefined()
    controller.panelAction(a, { type: 'drawings', symbol: 'AAA', drawings: [] })
    expect(list(b)?.AAA.map((d) => d.id)).toEqual(['dw_x', 'dw_y'])
    expect(list(c)?.AAA.map((d) => d.id)).toEqual(['dw_x', 'dw_y'])

    expect(controller.panelAction(a, { type: 'drawingSync', mode: 'all' as never }).ok).toBe(false)
    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY)!)
    saved.workspaces[0].drawingSync = 'everywhere'
    expect(decodeWorkspaceState(JSON.stringify(saved))).toBeNull()
  })

  it('撤销与重做（#696）：画图、指标、设置各撤一步再重做，状态往返一致；周期不进历史；连着改同一项一秒内算一步', () => {
    vi.useFakeTimers()
    try {
      const { controller, workspaceId } = setup()
      const id = controller.addWidget(workspaceId, 'p1', 'chart')!
      const widget = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0]
      const depth = () => controller.store.state.history[id]
      const line = {
        id: 'dw_1',
        kind: 'trend-line',
        points: [
          { time: 1, price: 10 },
          { time: 2, price: 11 },
        ],
        style: { color: '#ff0000', lineWidth: 1, lineStyle: 'solid' },
      } as unknown as Drawing
      expect(controller.panelAction(id, { type: 'undo' }).ok).toBe(false)

      // 画图
      controller.panelAction(id, { type: 'drawings', symbol: 'AAA', drawings: [line] })
      expect(depth()).toEqual({ undo: 1, redo: 0 })
      expect(controller.panelAction(id, { type: 'undo' })).toEqual({ ok: true })
      expect(widget().drawings).toBeUndefined()
      expect(depth()).toEqual({ undo: 0, redo: 1 })
      expect(controller.panelAction(id, { type: 'redo' })).toEqual({ ok: true })
      expect(widget().drawings?.AAA).toEqual([line])

      // 指标
      vi.advanceTimersByTime(2000)
      const added = controller.panelAction(id, { type: 'addLayer', ref: 'rsi' })
      expect(added.ok).toBe(true)
      const withRsi = widget().config.layers
      controller.panelAction(id, { type: 'undo' })
      expect(widget().config.layers.some((layer) => layer.ref === 'rsi')).toBe(false)
      controller.panelAction(id, { type: 'redo' })
      expect(widget().config.layers).toEqual(withRsi)

      // 设置；周期不进历史，撤销颜色时周期留着
      controller.panelAction(id, { type: 'set', key: 'magnet', value: 'weak' })
      vi.advanceTimersByTime(300)
      controller.panelAction(id, { type: 'set', key: 'magnet', value: 'strong' })
      const before = depth().undo
      controller.panelAction(id, { type: 'set', key: 'timeframe', value: 'H1' })
      expect(depth().undo).toBe(before)
      controller.panelAction(id, { type: 'undo' })
      // weak、strong 一秒内连着改，一步撤回改之前
      expect(widget().config.settings.magnet).toBeUndefined()
      expect(widget().config.settings.timeframe).toBe('H1')
      controller.panelAction(id, { type: 'redo' })
      expect(widget().config.settings.magnet).toBe('strong')

      // 新的改动清掉重做
      controller.panelAction(id, { type: 'undo' })
      expect(depth().redo).toBe(1)
      vi.advanceTimersByTime(2000)
      controller.panelAction(id, { type: 'set', key: 'hideDrawings', value: true })
      expect(depth().redo).toBe(0)

      // 撤到底：画图、指标都没了
      while (controller.panelAction(id, { type: 'undo' }).ok);
      expect(widget().drawings).toBeUndefined()
      expect(widget().config.layers.some((layer) => layer.ref === 'rsi')).toBe(false)
      expect(widget().config.settings.hideDrawings).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('撤销与重做（#696）：面板关掉后它的撤销计数也清掉', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    controller.panelAction(id, { type: 'addLayer', ref: 'rsi' })
    expect(controller.store.state.history[id]).toEqual({ undo: 1, redo: 0 })
    controller.closeWidgetTab(workspaceId, 'p1', 0)
    expect(controller.store.state.history[id]).toBeUndefined()
  })

  it('撤销与重做（#696）：还原 Agent 试穿时撤销历史也换回试穿前，试穿的改动撤销不回来；接受了就留着', () => {
    vi.useFakeTimers()
    try {
      const { controller, workspaceId } = setup()
      const id = controller.addWidget(workspaceId, 'p1', 'chart')!
      const layers = () => controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config.layers
      const who = { agent: 'script:x', agentName: 'x', workspaceId }
      const tryLayer = (ref: string) => {
        vi.advanceTimersByTime(2000)
        controller.tryOn(who, () => controller.panelAction(id, { type: 'addLayer', ref }), id)
      }
      controller.panelAction(id, { type: 'set', key: 'magnet', value: 'weak' })
      const own = controller.store.state.history[id]

      // 试穿两次再还原：历史回到试穿前，撤销撤的是人自己那一步，不会把 RSI 带回来
      tryLayer('rsi')
      tryLayer('macd')
      controller.revertTrial()
      expect(controller.store.state.history[id]).toEqual(own)
      expect(controller.panelAction(id, { type: 'undo' })).toEqual({ ok: true })
      expect(layers().some((layer) => layer.ref === 'rsi' || layer.ref === 'macd')).toBe(false)
      controller.panelAction(id, { type: 'redo' })

      // 接受了：试穿的改动留在历史里，能撤
      tryLayer('rsi')
      controller.acceptTrial()
      expect(controller.store.state.history[id].undo).toBe(own.undo + 1)
      controller.panelAction(id, { type: 'undo' })
      expect(layers().some((layer) => layer.ref === 'rsi')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('撤销与重做（#696）：套用指标模板算一步，撤销换回原来的指标；存模板不进这张图的历史', () => {
    const { controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const refs = () =>
      controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config.layers.map((layer) => layer.ref)
    controller.panelAction(id, { type: 'addLayer', ref: 'rsi' })
    expect(controller.panelAction(id, { type: 'indicatorTemplate', op: 'save', name: 'R' }).ok).toBe(true)
    controller.panelAction(id, { type: 'undo' })
    const before = refs()
    const depth = controller.store.state.history[id].undo
    expect(controller.panelAction(id, { type: 'indicatorTemplate', op: 'apply', name: 'R' }).ok).toBe(true)
    expect(refs()).not.toEqual(before)
    expect(controller.store.state.history[id].undo).toBe(depth + 1)
    controller.panelAction(id, { type: 'undo' })
    expect(refs()).toEqual(before)
  })

  // 交易会话、显示市场时段、盘前盘后阴影、时段色带、市场事件、时区的「交易所」已经拿掉（#200）；存档不写迁移，读的时候忽略。
  it('旧存档里图表带着已拿掉的设置项和「交易会话」工具：工作区照常读出来，认得的设置照旧（「交易所」时区现在是合法值）', () => {
    const { storage, controller, workspaceId } = setup()
    const id = controller.addWidget(workspaceId, 'p1', 'chart')!
    const saved = JSON.parse(storage.data.get(WORKSPACE_STORAGE_KEY)!)
    const widget = saved.workspaces[0].layout.panes[0].widgets[0]
    widget.config.settings = {
      session: 'rth',
      marketSessions: ['ny'],
      extendedShading: false,
      sessionBands: true,
      showEvents: false,
      eventGlyphs: false,
      timezone: 'exchange',
      grid: 'horizontal',
    }
    widget.config.toolbar = { hidden: ['session'], order: ['session', 'settings'] }
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(saved))

    const reloaded = createConsoleController(storage)
    expect(reloaded.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].id).toBe(id)
    const read = connectTestAgent(reloaded).describe().workspaces[0].panes[0].widgets[0]
    expect(read.settings).toMatchObject({ timezone: 'exchange', grid: 'horizontal' })
    for (const key of ['session', 'marketSessions', 'extendedShading', 'sessionBands', 'showEvents', 'eventGlyphs'])
      expect(Object.keys(read.settings)).not.toContain(key)
    expect([...read.toolbar.visible, ...read.toolbar.hidden]).not.toContain('session')
    expect(read.toolbar.visible[0]).toBe('settings')
    // 改一次设置：旧键从存档里掉，工具条里认得的留下。
    expect(reloaded.panelAction(id, { type: 'set', key: 'cursor', value: 'dot' })).toEqual({ ok: true })
    expect(reloaded.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].config.settings).toEqual({
      grid: 'horizontal',
      cursor: 'dot',
      timezone: 'exchange',
    })
  })
})

// 旧版首屏（交易布局：图表、自选、品种详情、右下一格页签）：存过的工作区不迁移，所以拿它的存档当「存过的用户」。
// 下面几处只是要一个现成的图表加页签的布局，不是在测首屏。
const deskController = () => {
  const storage = memory()
  storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(initialWorkspaceState()))
  return createConsoleController(storage)
}

describe('首屏默认工作区（交易布局）', () => {
  const fresh = () => createConsoleController(memory())
  const kindsOf = (controller: ReturnType<typeof fresh>) =>
    controller.activeWorkspace().layout.panes.map((pane) => pane.widgets.map((widget) => widget.kind))
  const leaves = (node: ReturnType<typeof defaultLayout>['tree']): string[] =>
    node.kind === 'pane' ? [node.instanceId] : node.children.flatMap(leaves)

  const tradingPanes = [['chart'], ['accounts'], ['orderBook', 'trades', 'watchlist'], ['orderTicket']]
  const sim = [{ ...newPublicConnection('sim')!, on: true }]
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const symbols = (controller: ConsoleController) =>
    controller
      .activeWorkspace()
      .layout.panes.flatMap((pane) => pane.widgets.filter((item) => item.group === 'A').map((item) => item.symbol))

  it('等待目录期间主动选过再清空，迟到的结果不会改回默认品种', async () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    const source = liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!
    const directory = await source.directory()
    const pending = Promise.resolve(directory)
    vi.spyOn(source, 'directory').mockReturnValueOnce(pending)
    controller.receiveConnections(sim)
    controller.panelAction(chart.id, { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' })
    controller.panelAction(chart.id, { type: 'symbol', symbol: null })
    await pending
    expect(symbols(controller)).toEqual(Array(6).fill(null))
  })

  it('别的窗口选过又清空：这边迟到的目录不再填回默认品种', async () => {
    const env = createWindowsEnv()
    const w1 = env.openWindow()
    const first = w1.controller.store.state.workspace.activeWorkspaceId
    await w1.controller.claimWorkspace(first)
    w1.controller.createWorkspace('ws-2')
    await env.flush()
    const w2 = env.openWindow()
    await w2.controller.claimWorkspace('ws-2')
    const other = w2.controller.addWidget('ws-2', 'p1', 'chart')!
    w2.controller.panelAction(other, { type: 'group', group: 'A' })
    for (const window of [w1, w2]) window.controller.receiveConnections(sim)
    const source = liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!
    const directory = await source.directory()
    let arrive = () => {}
    const late = new Promise<typeof directory>((resolve) => (arrive = () => resolve(directory)))
    const spy = vi.spyOn(source, 'directory').mockReturnValue(late)
    w1.controller.createWorkspaceFromTemplate('four', 'crypto-4-charts')
    await w1.controller.claimWorkspace('four')
    expect(spy).toHaveBeenCalled()
    const four = () =>
      w1.controller.store.state.workspace.workspaces
        .find((item) => item.id === 'four')!
        .layout.panes.flatMap((pane) => pane.widgets.filter((item) => item.group === 'A').map((item) => item.symbol))
    w2.controller.panelAction(other, { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' })
    expect(four()).toEqual(Array(4).fill('SIM2USDT-PERP.SIM'))
    w2.controller.panelAction(other, { type: 'symbol', symbol: null })
    arrive()
    await late
    await env.flush()
    expect(four()).toEqual(Array(4).fill(null))
  })

  it('无默认连接时不补选，稍后手动连上也不追填；新建的四图仍按同组联动', async () => {
    const controller = fresh()
    controller.receiveConnections([])
    controller.receiveConnections(sim)
    controller.createWorkspaceFromTemplate('four', 'crypto-4-charts')
    const target = await defaultTarget(liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!)
    await vi.waitFor(() => expect(symbols(controller)).toEqual(Array(4).fill(target!.ref)))
    expect(controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].symbol).toBeNull()
    controller.createWorkspaceFromTemplate('watch', 'cn-watch')
    expect(symbols(controller).every((symbol) => symbol === null)).toBe(true)
  })

  it('目录失败后显示原因，手选再清空不重新显示错误', async () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    const status = () => controller.store.state.openingSymbols?.get(chart.id)
    expect(status()).toBe('pending')
    const source = liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!
    vi.spyOn(source, 'directory').mockRejectedValueOnce(new Error('offline'))
    controller.receiveConnections(sim)
    await vi.waitFor(() => expect(status()).toEqual({ error: expect.stringContaining('品种目录') }))
    controller.panelAction(chart.id, { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' })
    controller.panelAction(chart.id, { type: 'symbol', symbol: null })
    expect(status()).toBeUndefined()
  })

  it('目录失败后断开唯一的行情源：旧错误清掉，不重新选品种', async () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    const status = () => controller.store.state.openingSymbols?.get(chart.id)
    const source = liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!
    vi.spyOn(source, 'directory').mockRejectedValueOnce(new Error('offline'))
    controller.receiveConnections(sim)
    await vi.waitFor(() => expect(status()).toEqual({ error: expect.stringContaining('品种目录') }))
    controller.receiveConnections([])
    expect(status()).toBeUndefined()
    expect(chart.symbol).toBeNull()
  })

  it('目录失败后又开了别的行情源：旧错误清掉，失败的源还连着也一样', async () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    const status = () => controller.store.state.openingSymbols?.get(chart.id)
    const source = liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!
    vi.spyOn(source, 'directory').mockRejectedValueOnce(new Error('offline'))
    controller.receiveConnections(sim)
    await vi.waitFor(() => expect(status()).toEqual({ error: expect.stringContaining('品种目录') }))
    const other = sim.map((row) => ({ ...row, id: 'other', provider: 'okx' }))
    controller.receiveConnections([...sim, ...other] as never)
    expect(status()).toBeUndefined()
    expect(chart.symbol).toBeNull()
  })

  it('目录还没回来就换了行情源：旧源迟到的失败不显示', async () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    const status = () => controller.store.state.openingSymbols?.get(chart.id)
    let fail = () => {}
    const late = new Promise<never>((_, reject) => (fail = () => reject(new Error('timeout'))))
    const source = liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!
    const asked = vi.spyOn(source, 'directory').mockReturnValueOnce(late)
    controller.receiveConnections(sim)
    await vi.waitFor(() => expect(asked).toHaveBeenCalled())
    controller.receiveConnections(sim.map((row) => ({ ...row, id: 'other', provider: 'okx' })) as never)
    fail()
    await vi.waitFor(() => expect(status()).not.toBe('pending'))
    expect(status()).toBeUndefined()
  })

  it('首次连接只初始化一次，清空后重连和读档都保留空组', async () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    controller.receiveConnections(sim)
    const target = await defaultTarget(liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!)
    expect(target?.perp).toBe(true)
    await vi.waitFor(() => expect(symbols(controller)).toEqual(Array(6).fill(target!.ref)))
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    controller.panelAction(chart.id, { type: 'symbol', symbol: null })
    controller.receiveConnections(sim)
    const restored = createConsoleController(storage)
    restored.receiveConnections(sim)
    await liveSourceFor('SIM1USDT-PERP.SIM', ['service:sim'])!.directory()
    expect(symbols(controller)).toEqual(Array(6).fill(null))
    expect(symbols(restored)).toEqual(Array(6).fill(null))
  })

  it('最近品种跳过股票，在原图清空后仍用于新建的专业布局，不回填原图', async () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    for (const symbol of ['SIM2USDT-PERP.SIM', '600519.XSHG', null])
      controller.panelAction(chart.id, { type: 'symbol', symbol })
    controller.receiveConnections(sim)
    controller.createWorkspaceFromTemplate('pro', 'crypto-pro-right')
    await vi.waitFor(() => expect(new Set(symbols(controller))).toEqual(new Set(['SIM2USDT-PERP.SIM'])))
    expect(controller.store.state.workspace.workspaces[0].layout.panes[0].widgets[0].symbol).toBeNull()
  })

  it('新用户第一次打开：主图下方账户，右栏上盘口下下单', () => {
    const controller = fresh()
    expect(kindsOf(controller)).toEqual(tradingPanes)
    const { layout } = controller.activeWorkspace()
    expect(layout.panes[0].widgets[0].config.settings).toMatchObject({ timeframe: 'H1' })
    expect(layout.panes[2].widgets[0].config.settings.ticker).toBe(false)
    expect(layout.panes.map((pane) => pane.activeWidgetIndex)).toEqual([0, 0, 0, 0])
    expect(layout.focusedPaneId).toBe('p1')
    expect(layout.maximizedPaneId).toBeNull()
    expect(controller.activeWorkspace().market).toBe('all')
  })

  it('分割树的叶子与格子一一对上，右栏上下两格', () => {
    const { layout } = fresh().activeWorkspace()
    expect(leaves(layout.tree).sort()).toEqual(layout.panes.map((pane) => pane.id).sort())
    const root = layout.tree
    if (root.kind !== 'split' || root.axis !== 'row') throw new Error('根应是左右分割')
    const [left, right] = root.children
    if (left.kind !== 'split' || left.axis !== 'column') throw new Error('左侧应为上下分割')
    if (right.kind !== 'split' || right.axis !== 'column') throw new Error('右侧应为上下分割')
    expect([...left.children, ...right.children]).toEqual([
      { kind: 'pane', instanceId: 'p1' },
      { kind: 'pane', instanceId: 'p2' },
      { kind: 'pane', instanceId: 'p3' },
      { kind: 'pane', instanceId: 'p4' },
    ])
  })

  it('交易布局所有页签同在联动组 A，初始无品种，从账户选股后一起切换', () => {
    const controller = fresh()
    const widgets = controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    expect(widgets.every((widget) => widget.group === 'A')).toBe(true)
    expect(widgets.every((widget) => widget.symbol === null)).toBe(true)
    const accounts = widgets.find((widget) => widget.kind === 'accounts')!
    expect(controller.panelAction(accounts.id, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })).toEqual({ ok: true })
    const after = controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    expect(after.filter((widget) => widget.group === 'A').map((widget) => widget.symbol)).toEqual(
      Array(tradingPanes.flat().length).fill('SIM1USDT-PERP.SIM'),
    )
  })

  it('来源记成交易模板，改动后「恢复默认布局」回到交易', () => {
    const controller = fresh()
    const workspace = controller.activeWorkspace()
    expect(workspace.origin).toEqual({ kind: 'template', template: 'trading-desk' })
    expect(controller.resetLayoutBlocker(workspace.id)).toBeNull()
    controller.closeWidgetTab(workspace.id, 'p3', 0)
    expect(kindsOf(controller)).not.toEqual(kindsOf(fresh()))
    expect(controller.resetLayout(workspace.id)).toEqual({ ok: true })
    expect(kindsOf(controller)).toEqual(tradingPanes)
  })

  it('首屏只在内存里换：没动过就不写存档（再开仍是首屏），动过才存、读回来是用户自己的布局，不再套默认', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    expect(storage.data.get(WORKSPACE_STORAGE_KEY)).toBeUndefined()
    const widget = controller.activeWorkspace().layout.panes[0].widgets[0]
    expect(widget.kind).toBe('chart')
    controller.panelAction(widget.id, { type: 'set', key: 'timeframe', value: 'M15' })
    const saved = storage.data.get(WORKSPACE_STORAGE_KEY)!
    expect(serializeWorkspaceState(decodeWorkspaceState(saved)!)).toBe(saved)
    controller.closeWidgetTab(controller.activeWorkspace().id, 'p3', 0)
    const reloaded = createConsoleController(storage).activeWorkspace().layout
    expect(reloaded.panes.find((pane) => pane.id === 'p3')!.widgets.map((item) => item.kind)).toEqual([
      'trades',
      'watchlist',
    ])
  })

  it('重开已存的三格交易工作区仍能识别，不重排、不改写存档', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    controller.setWorkspaceLayout(controller.activeWorkspace().id, {
      layout: {
        split: 'row',
        children: [
          {
            split: 'column',
            children: [
              { panels: [{ kind: 'chart' }, { kind: 'watchlist' }, { kind: 'orderBook' }] },
              { panels: [{ kind: 'accounts' }] },
            ],
          },
          { panels: [{ kind: 'orderTicket' }] },
        ],
      },
    })
    const original = controller.activeWorkspace().layout
    expect(original.panes).toHaveLength(3)
    const saved = storage.getItem(WORKSPACE_STORAGE_KEY)
    const reopened = createConsoleController(storage).activeWorkspace()
    expect(isTradingDesk(reopened)).toBe(true)
    expect(reopened.layout).toEqual(original)
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).toBe(saved)
  })

  it('默认来源的交易布局保留市场深度，明细由账户面板承载', () => {
    const controller = deskController()
    expect(kindsOf(controller)).toEqual([['chart'], ['watchlist'], ['symbolDetails'], ['dom', 'accounts']])
    expect(controller.activeWorkspace().origin).toEqual({ kind: 'default' })
  })

  it('存档损坏时也使用交易首屏，原存档不改写', () => {
    const storage = memory()
    const broken = JSON.stringify({ ...JSON.parse(serializeWorkspaceState(initialWorkspaceState())), version: 1 })
    storage.setItem(WORKSPACE_STORAGE_KEY, broken)
    const controller = createConsoleController(storage)
    expect(controller.store.state.archiveStatus).toBe('invalid')
    expect(kindsOf(controller)).toEqual(tradingPanes)
    expect(controller.activeWorkspace().origin).toEqual({ kind: 'template', template: 'trading-desk' })
    expect(storage.data.get(WORKSPACE_STORAGE_KEY)).toBe(broken)
    // 乱存的不是 JSON 也一样
    const garbage = memory()
    garbage.setItem(WORKSPACE_STORAGE_KEY, 'not json')
    const again = createConsoleController(garbage)
    expect(again.store.state.archiveStatus).toBe('invalid')
    expect(kindsOf(again)).toEqual(tradingPanes)
  })

  it('首屏模板：跨市场与加密是交易，A 股是 A 股复盘，新标签的默认只有 A 股', () => {
    expect(FIRST_SCREEN_TEMPLATE).toEqual({ all: 'trading-desk', cn: 'cn-overview', crypto: 'trading-desk' })
    expect(DEFAULT_TEMPLATE).toEqual({ cn: 'cn-overview' })
    expect(Object.keys(FIRST_SCREEN_TEMPLATE)).not.toContain('us')
  })

  it('新标签照旧：跨市场与加密市场的新标签都是两个空格子', () => {
    const controller = fresh()
    const layoutOf = (workspaceId: string) =>
      controller.store.state.workspace.workspaces.find((item) => item.id === workspaceId)!.layout
    const id = controller.createWorkspace('tab-2')!
    expect(layoutOf(id).panes.map((pane) => pane.widgets.length)).toEqual([0, 0])
    controller.setMarket(controller.activeWorkspace().id, 'crypto')
    const crypto = controller.createWorkspace('tab-crypto')!
    expect(layoutOf(crypto).panes.map((pane) => pane.widgets.length)).toEqual([0, 0])
    expect(controller.store.state.workspace.workspaces.find((item) => item.id === crypto)!.origin).not.toEqual({
      kind: 'template',
      template: 'trading-desk',
    })
  })

  it('A 股语境（工作区市场是 cn）的新标签第一屏是全市场看板，没有市场深度、仓位、订单、账户（#2236）', () => {
    const controller = fresh()
    controller.setMarket(controller.activeWorkspace().id, 'cn')
    const id = controller.createWorkspace('tab-cn')!
    const workspace = controller.store.state.workspace.workspaces.find((item) => item.id === id)!
    expect(workspace.market).toBe('cn')
    const widgets = workspace.layout.panes.flatMap((pane) => pane.widgets)
    expect(widgets.map((widget) => widget.kind)).toEqual(['analysis'])
    expect(JSON.parse(String(widgets[0].config.settings.board)).preset).toBe(DEFAULT_TEMPLATE.cn)
    expect(widgets[0].group).toBe('A')
    for (const trading of ['dom', 'positions', 'orders', 'accounts', 'orderTicket'])
      expect(widgets.some((widget) => widget.kind === trading)).toBe(false)
  })

  it('从交易模板新建沿用焦点页签的品种，整组包括下单面板一起看它，不改原工作区', async () => {
    const controller = fresh()
    const source = controller.activeWorkspace().id
    controller.setWorkspaceLayout(source, {
      layout: {
        split: 'row',
        children: [
          { panels: [{ kind: 'chart', symbol: 'SIM1USDT-PERP.SIM' }] },
          { panels: [{ kind: 'chart', symbol: 'SIM2USDT-PERP.SIM' }] },
        ],
      },
    })
    controller.focusPane(source, 'p2')
    controller.receiveConnections(sim)
    const before = controller.activeWorkspace().layout
    expect(controller.createWorkspaceFromTemplate('desk', 'trading-desk')).toBe('desk')
    await vi.waitFor(() => expect(symbols(controller)[0]).toBe('SIM2USDT-PERP.SIM'))
    const widgets = controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
    expect(widgets.find((item) => item.kind === 'orderTicket')?.symbol).toBe('SIM2USDT-PERP.SIM')
    expect(widgets.every((item) => item.symbol === 'SIM2USDT-PERP.SIM')).toBe(true)
    expect(controller.store.state.workspace.workspaces.find((item) => item.id === source)?.layout).toEqual(before)
  })

  it.each(['trading-desk', 'trading-desk-wide', 'quant-research', 'strategy-run'])(
    '正在看的和最近手选的不是同一个时，从 %s 新建带的是正在看的',
    (template) => {
      const controller = fresh()
      const source = controller.activeWorkspace().id
      controller.setWorkspaceLayout(source, {
        layout: { panels: [{ kind: 'chart', symbol: 'SIM2USDT-PERP.SIM' }] },
      })
      controller.receiveConnections(sim)
      controller.createWorkspace('other')
      controller.setWorkspaceLayout('other', { layout: { panels: [{ kind: 'chart' }] } })
      const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
      controller.panelAction(chart.id, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })
      expect(controller.store.state.prefs.recentSymbols[0]).toBe('SIM1USDT-PERP.SIM')
      controller.activateWorkspace(source)
      const id = controller.createWorkspaceFromTemplate(`desk-${template}`, template)!
      const made = controller.store.state.workspace.workspaces.find((item) => item.id === id)!
      const group = made.layout.panes.flatMap((pane) => pane.widgets).filter((item) => item.group === 'A')
      expect(group.length).toBeGreaterThan(0)
      expect(group.every((item) => item.symbol === 'SIM2USDT-PERP.SIM')).toBe(true)
    },
  )

  it.each(['all', 'cn'] as const)('正在看 A 股（市场 %s）时从交易模板新建，图表和下单面板都带着那只股票', (market) => {
    const controller = fresh()
    const source = controller.activeWorkspace().id
    controller.setMarket(source, market)
    controller.setWorkspaceLayout(source, {
      layout: { panels: [{ kind: 'chart', symbol: '600519.XSHG' }] },
    })
    controller.receiveConnections(sim)
    for (const template of ['trading-desk', 'quant-research', 'strategy-run']) {
      controller.activateWorkspace(source)
      const id = controller.createWorkspaceFromTemplate(`cn-${template}`, template)!
      const made = controller.store.state.workspace.workspaces.find((item) => item.id === id)!
      const group = made.layout.panes.flatMap((pane) => pane.widgets).filter((item) => item.group === 'A')
      expect(group.length).toBeGreaterThan(0)
      expect(group.every((item) => item.symbol === '600519.XSHG')).toBe(true)
      expect(group.some((item) => controller.store.state.openingSymbols?.has(item.id))).toBe(false)
    }
  })

  it('焦点页签没品种时取主图品种，监控只沿用到联动组', async () => {
    const controller = fresh()
    const source = controller.activeWorkspace().id
    controller.setWorkspaceLayout(source, {
      layout: {
        split: 'row',
        children: [{ panels: [{ kind: 'runCenter' }] }, { panels: [{ kind: 'chart', symbol: 'SIM1USDT-PERP.SIM' }] }],
      },
    })
    controller.receiveConnections(sim)
    controller.createWorkspaceFromTemplate('desk', 'trading-desk')
    await vi.waitFor(() => expect(symbols(controller)[0]).toBe('SIM1USDT-PERP.SIM'))
    controller.createWorkspaceFromTemplate('watch', 'monitor')
    await vi.waitFor(() => expect(symbols(controller)).toEqual(['SIM1USDT-PERP.SIM', 'SIM1USDT-PERP.SIM']))
    expect(controller.activeWorkspace().layout.panes[0].widgets[0].symbol).toBeNull()
  })

  it('从交易模板新建与首屏布局一致，所有页签都在联动组 A', () => {
    const controller = fresh()
    const id = controller.createWorkspaceFromTemplate('tab-desk', 'trading-desk')!
    const layout = controller.store.state.workspace.workspaces.find((item) => item.id === id)!.layout
    expect(layout.panes.map((pane) => pane.widgets.map((widget) => widget.kind))).toEqual(tradingPanes)
    expect(layout.panes.flatMap((pane) => pane.widgets).every((widget) => widget.symbol === null)).toBe(true)
    expect(layout.panes.flatMap((pane) => pane.widgets).every((widget) => widget.group === 'A')).toBe(true)
  })
})

describe('新开的面板继承联动组的品种', () => {
  const fresh = deskController
  const workspaceId = (controller: ReturnType<typeof fresh>) => controller.activeWorkspace().id
  const widgetOf = (controller: ReturnType<typeof fresh>, id: string | null) =>
    controller
      .activeWorkspace()
      .layout.panes.flatMap((pane) => pane.widgets)
      .find((widget) => widget.id === id)!

  it('当前页签在联动组 A、组里已有品种：新开的磁带进组 A、拿到那个品种', () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    controller.panelAction(chart.id, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })
    const added = widgetOf(controller, controller.addWidget(workspaceId(controller), 'p1', 'smartTape'))
    expect(added.group).toBe('A')
    expect(added.symbol).toBe('SIM1USDT-PERP.SIM')
  })

  it('联动组里没有品种：进组但品种仍为空（不画假数据）', () => {
    const controller = fresh()
    const added = widgetOf(controller, controller.addWidget(workspaceId(controller), 'p1', 'smartTape'))
    expect(added.group).toBe('A')
    expect(added.symbol).toBeNull()
  })

  it('当前页签不在联动组里：新面板不联动、品种为空', () => {
    const controller = fresh()
    const chart = controller.activeWorkspace().layout.panes[0].widgets[0]
    controller.panelAction(chart.id, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })
    controller.panelAction(chart.id, { type: 'group', group: null })
    const added = widgetOf(controller, controller.addWidget(workspaceId(controller), 'p1', 'smartTape'))
    expect(added.group).toBeNull()
    expect(added.symbol).toBeNull()
  })
})

describe('连上第一个数据源时填自选', () => {
  const watchlistRefs = (controller: ReturnType<typeof createConsoleController>) =>
    watchlistSymbols(controller.store.state.prefs.watchlists[0])

  it('自选是空的：用这个数据源目录里成交额最大的几个品种填上，不超过 8 个', async () => {
    const { controller } = setup()
    expect(watchlistRefs(controller)).toEqual([])
    controller.setConnection('service:sim', true)
    await vi.waitFor(() => expect(watchlistRefs(controller).length).toBeGreaterThan(0))
    const refs = watchlistRefs(controller)
    expect(refs.length).toBeLessThanOrEqual(8)
    expect(new Set(refs).size).toBe(refs.length)
    expect(refs.every((ref) => /\.(SIM|XSHG|XSHE|BJSE)$/.test(ref))).toBe(true)
  })

  it('用户已经放了品种：不动', async () => {
    const { controller } = setup()
    controller.watchlistAction({ type: 'add', list: 'w-default', symbols: ['MINE.SIM'] })
    controller.setConnection('service:sim', true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(watchlistRefs(controller)).toEqual(['MINE.SIM'])
  })

  it('偏好里留着服务已不再发布的数据源：连上新的仍然填自选（按真正连着的数据源判断，不看存下的 id 个数）', async () => {
    const { controller } = setup()
    controller.setConnection('service:old', true)
    // 默认偏好里还有币安（#325 起首次打开默认连着），测试的服务不发布它，跟 service:old 一样是存着却没真连上的
    expect(openSourceIds(controller.store.state.prefs.connections)).toEqual(['service:binance', 'service:old'])
    controller.setConnection('service:sim', true)
    await vi.waitFor(() => expect(watchlistRefs(controller).length).toBeGreaterThan(0))
  })
})

describe('主体是图的面板加进小格子（#2271 第 2 条）', () => {
  const fresh = deskController

  it('分析组件加进右列的小格子：另在底边切一条全宽的格子放它，焦点给它；原来的面板都还在', () => {
    const controller = fresh()
    const { id: workspaceId, layout: before } = controller.activeWorkspace()
    const id = controller.addWidget(workspaceId, 'p2', 'analysis')!
    const { layout } = controller.activeWorkspace()
    expect(layout.panes).toHaveLength(before.panes.length + 1)
    const pane = layout.panes.at(-1)!
    expect(pane.widgets.map((widget) => widget.id)).toEqual([id])
    expect(layout.focusedPaneId).toBe(pane.id)
    // 右列自选那一格没有多出页签。
    expect(layout.panes.find((item) => item.id === 'p2')!.widgets).toHaveLength(1)
  })

  it('加进整列的图表格（本来就够大）或加别的面板：照旧当页签', () => {
    const controller = fresh()
    const { id: workspaceId, layout: before } = controller.activeWorkspace()
    controller.addWidget(workspaceId, 'p1', 'analysis')
    controller.addWidget(workspaceId, 'p2', 'logs')
    const { layout } = controller.activeWorkspace()
    expect(layout.panes).toHaveLength(before.panes.length)
    expect(layout.panes.find((item) => item.id === 'p1')!.widgets.map((widget) => widget.kind)).toEqual([
      'chart',
      'analysis',
    ])
  })

  it('一步撤销：布局回到加之前', () => {
    const controller = fresh()
    const { id: workspaceId, layout: before } = controller.activeWorkspace()
    controller.addWidget(workspaceId, 'p2', 'analysis')
    expect(controller.undoLayout(workspaceId).ok).toBe(true)
    expect(controller.activeWorkspace().layout.panes.map((pane) => pane.id)).toEqual(
      before.panes.map((pane) => pane.id),
    )
  })
})

const openAfterUndo = {
  提醒看图: (c: ConsoleController) => c.showAlertOnChart('BTCUSDT.BINANCE', 1),
  帮助: (c: ConsoleController) => c.openHelp('help:screener'),
  快捷面板: (c: ConsoleController) => c.showPanel('watchlist'),
  日志: (c: ConsoleController) => c.openInJournal('acc-1'),
  会话: (c: ConsoleController) => c.askAgent(null),
  回测: (c: ConsoleController) => c.openBacktest(c.activeWorkspace().id, 'p1'),
}
it.each(Object.entries(openAfterUndo))('撤销后从%s新增面板，重做不能移走设置', (_, open) => {
  const { controller, workspaceId, storage } = setup()
  controller.resizeWorkspace(workspaceId, 0.65)
  expect(controller.undoLayout(workspaceId).ok).toBe(true)
  const redo = () => controller.store.state.layoutHistory[workspaceId]?.redo ?? 0
  expect(redo()).toBe(1)
  open(controller)
  const widgets = controller.activeWorkspace().layout.panes.flatMap((pane) => pane.widgets)
  expect(widgets).toHaveLength(1)
  const { id, kind } = widgets[0]
  expect(controller.panelAction(id, { type: 'rename', title: '复盘' }).ok).toBe(true)
  if (kind === 'chart') expect(controller.panelAction(id, { type: 'addLayer', ref: 'rsi' }).ok).toBe(true)
  const saved = controller.ownWidget(id)!
  expect.soft(redo()).toBe(0)
  expect.soft(controller.redoLayout(workspaceId).ok).toBe(false)
  expect(createConsoleController(storage).ownWidget(id)).toMatchObject({ title: '复盘', config: saved.config })
})
