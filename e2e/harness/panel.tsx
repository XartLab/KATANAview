// SPDX-License-Identifier: AGPL-3.0-only
import { applyConnectionAction } from '../../src/connections/connect/connection-actions'
import { newConnection, openSourceIds, withSourceOn, type Connection } from '../../src/connections/connect/connection'
import { createStore, useSelector } from '@tanstack/react-store'
import type { ChartApi } from '@katanaview/chart'
import { GpuStage } from '@katanaview/chart/gpu'
import { useEffect, useState, type ReactNode } from 'react'
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { activateLocale, i18n } from '../../src/i18n/i18n'
import { installAgentBridge } from '../../src/agent/bridge'
import { connectTestAgent } from '../../src/agent/test-agent'
import { EMPTY_PERMISSIONS, type Level, type Resource } from '../../src/connections/agent/agent-permissions'
import { createExecutionClient, type ExecutionClient } from '../../src/execution/client'
import { appFidelity, appSpecFor } from '../../src/execution/replay-hints'
import { createSimFeed } from '@katanaview/market/sim'
import { createChart } from '@katanaview/chart'
import { drawHoldingStrip } from '../../src/panels/chart/indicators/holding-strip'
import { drawOverlay } from '../../src/panels/heatmap/heatmap-draw'
import { createConsoleController } from '../../src/workspace/store'
import {
  drawingSyncOf,
  emptyLayout,
  setDrawingSync,
  WORKSPACE_VERSION,
  writeDrawings,
  type WorkspaceState,
} from '../../src/workspace/model'
import {
  EMPTY_HISTORY,
  entryFor,
  record,
  restoredSettings,
  step,
  type History,
} from '../../src/workspace/templates/undo'
import {
  currentReplay,
  nextSession,
  setReplay,
  startReplay,
  upsertReplayTemplate,
  type Replay,
  type ReplaySave,
  type ReplayTemplate,
} from '../../src/connections/sources/replay'
import { datasetProvider, sourceById } from '../../src/connections/sources/sources'
import { createBriefBook } from '../../src/analysis/brief/book'
import { idbBriefPort } from '../../src/analysis/brief/idb-port'
import {
  createLocalServiceMonitor,
  discoverEndpoint,
  type LocalServiceMonitor,
  type ServiceEndpoint,
} from '../../src/connections/service/local-service'
import { buildAccountNames, setAccountNames } from '../../src/connections/connect/account-names'
import { createConnectionVault } from '../../src/connections/connect/connection-vault'
import { startServiceFeeds } from '../../src/connections/sources/service-feeds'
import { serviceLink, serviceSources } from '../../src/connections/sources/service-sources'
import { decodeAgentPref } from '../../src/connections/agent/agents'
import { createBrowserLedger } from '../../src/ledger/browser'
import { ledgerOutcome, type LedgerOutcome } from '../../src/ledger/outcome'
import {
  type LedgerAction,
  type Account,
  createLedger,
  type Ledger,
  type LedgerQuery,
  createMemoryPort,
} from '@katanaview/ledger'
import type { PanelKind } from '../../src/panels/catalog'
import {
  addLayer,
  moveColumn,
  moveLayer,
  resetTab,
  resolveSettings,
  updateColumn,
  updateLayer,
} from '../../src/panels/kit/config'
import {
  applyIndicatorTemplate,
  saveIndicatorTemplate,
  templateLayers,
  type IndicatorTemplate,
} from '../../src/panels/kit/settings/indicator-templates'
import { searchMarket, type SearchMarket } from '../../src/panels/kit/symbol/search-market'
import { MAX_CUSTOM_INTERVALS, PanelHostContext, type PanelHost } from '../../src/panels/kit/host'
import { applyDrawingToolAction, EMPTY_DRAWING_TOOLS } from '../../src/panels/kit/drawing/drawing-tools'
import { writeSymbolNote, type SymbolNotes } from '../../src/panels/kit/symbol/symbol-notes'
import { ReplayResultDialog } from '../../src/panels/replay-trading/ReplayResultDialog'
import { StockPreview } from '../../src/panels/symbol-details/StockPreview'
import { replayZoneOf } from '../../src/panels/replay-trading/replay-zone'
import { PanelMenuContext } from '../../src/panels/kit/toolbar/panel-menu-context'
import { PanelToolbar } from '../../src/panels/kit/toolbar/PanelToolbar'
import { panelMenuEntries } from '../../src/panels/panel-menu'
import { createFlowClient, FlowContext, type FlowPort } from '../../src/panels/kit/paint/flow-client'
import { createTicketPriceInbox } from '../../src/panels/kit/order/ticket-price'
import { createLinkBus } from '../../src/panels/kit/link-bus'
import { createStockPreview } from '../../src/panels/kit/symbol/stock-preview'
import { waitFor } from '../../src/panels/kit/order/trade-series'
import { createFlowHost } from '../../src/panels/kit/paint/flow-host'
import type { FromFlow } from '../../src/panels/kit/paint/flow-protocol'
import { createPaintClient, PaintContext, type PaintPort } from '../../src/panels/kit/paint/paint-client'
import { createPaintHost } from '../../src/panels/kit/paint/paint-host'
import type { FromPaint } from '../../src/panels/kit/paint/paint-protocol'
import { PaintScheduler } from '../../src/panels/kit/paint/paint-scheduler'
import type {
  ActionResult,
  ColumnState,
  Layer,
  PanelAction,
  PanelContext,
  PanelInstance,
  Settings,
  ShellDialog,
  SyncFlag,
} from '../../src/panels/kit/types'
import { decodeAlertPrefs, type AlertPrefs } from '../../src/panels/kit/alerts/alert-prefs'
import { DEFAULT_SOUND } from '../../src/panels/kit/alerts/alert-sound'
import { DEFAULT_SOUND_EVENTS } from '../../src/panels/kit/alerts/sound-events'
import { DEFAULT_VOICE_PREFS } from '../../src/panels/kit/alerts/voice-prefs'
import {
  applyAppearance,
  DEFAULT_APPEARANCE,
  decodeAppearance,
  setPackPalettes,
  type Appearance,
} from '../../src/styles/appearance'
import { readColors } from '../../src/panels/heatmap/HeatmapBody'
import { heatBackground } from '../../src/panels/heatmap/heatmap-view'
import { setDisplayZone } from '../../src/time/current'
import { decodeDisplayZone, parseDisplayZone, type DisplayZone } from '../../src/time/zone'
import { decodeAlerts, type AlertAction, type AlertBook } from '@katanaview/alerts'
import { alertMirror } from '../../src/connections/service/alerts-mirror'
import { monitorClient } from '../../src/connections/service/monitor'
import { createFakeAlertService } from '../../src/connections/service/test-alert-service'
import { applyTargetAction, type TargetAction, type TargetPortfolio } from '../../src/panels/kit/order/targets'
import { liveCharts } from '../../src/panels/chart/live-charts'
import { recordSymbolChange } from '../../src/panels/kit/symbol/recent-symbols'
import { applySymbolFavoriteAction } from '../../src/panels/kit/symbol/symbol-favorites'
import { applyWatchlistAction, decodeWatchlists, type Watchlist } from '../../src/panels/kit/symbol/watchlists'
import { knownInstrument, loadDirectory, useDirectory } from '../../src/connections/sources/data-sources'
import { SymbolSearch } from '../../src/shell/menus/SymbolSearch'
import { AlertToasts } from '../../src/shell/alerts/AlertToasts'
import { PendingQueue } from '../../src/shell/agents/PendingQueue'
import { TrialBar } from '../../src/shell/TrialBar'
import { DockLayout } from '../../src/panels/kit/DockLayout'
import {
  clampDockWidth,
  nextSettingsTarget,
  sameConfig,
  settingsObjects,
} from '../../src/panels/kit/settings/settings-model'
import { settingsOpeners } from '../../src/panels/kit/settings/settings-opener'
import type { LinkGroup } from '../../src/ui/Led'
import { panelName, specFor } from '../../src/panels/registry'
import { attachWorkerLogging } from '../../src/logging/global'
import { log, type LogStore } from '../../src/logging/log'
import { isWorkerError } from '../../src/logging/worker-errors'
import { PAINTERS } from '../../src/painters'
import { PanelBoundary } from '../../src/workspace/pane/PanelBoundary'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@katana-ui/tokens/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/chat.css'
import '../../src/styles/trace.css'
import '../../src/styles/graphite.css'
import '@katana-ui/react/ui.css'
import * as domDraw from '../../src/panels/dom/dom-draw'
import { applyScriptLibraryAction, type SavedScript } from '../../src/analysis/script/library'
import { applyMyToolAction, type MyTool } from '../../src/analysis/tools'
import { applyUserPageAction, type UserPage } from '../../src/analysis/user-page'
import { applyScreenAction, type Screen } from '../../src/panels/kit/screens'

// 面板的截图测试台：照应用一样挂一个面板的主体（列头、空态这些 DOM 都在），画家跟 Worker 里的是同一张表（src/painters.ts）、
// 同一个宿主与调度器，只是跑在页面这个线程里：Playwright 的 page.clock 管得到这里的时间，模拟行情才是固定的。
// 地址参数：kind 面板种类；symbol 品种；settings 设置的覆盖项（JSON）；columns 列状态、layers 图层（JSON，不给用默认）；
// 行情默认经本机服务（#324，真的服务进程、真的 WebSocket、测试车道的手动时钟）：连接是 service:sim，服务的地址与 token 由测试经
// window.katanaDiscover 交出（openPanel 建车道、放进页面，时间由测试用 setTime 拨）；connect=off 不接行情（看空态）；
// paint=worker 画家跑在真的画图 Worker 里（它自己连服务，
// 用 page.clock 管不到它的时间，所以经服务的用例不用假时钟）；width、height 面板大小；group 联动组；toolbar=on 在主体上面画面板的工具条（默认没有，
// 截图都不带；测工具条上的收藏按钮这类要点工具条的才开）。
// 行情回放跟应用一样是这个线程里的模块状态（connections/replay.ts）；画家也跑在页面里，不用另外发给 Worker。
// 自选列表、价格告警从 window.harnessWatchlists、window.harnessAlerts 读（openPanel 在页面加载前放上去），不给用默认的；
// 宿主看得到的别的工作区与面板（告警面板汇总磁带提醒用）从 window.harnessWorkspaces 读，不给就是空的。
// linked=off：服务连着、数据源一个都没连；search=on：面板请求打开品种搜索（ctx.openDialog）时真的挂出品种搜索对话框（收藏跟应用一样走 applySymbolFavoriteAction，只在页面里，不存），
// 选品种照应用一样换面板的品种；不开时只把请求记下来。
// toasts=on：挂上外壳的告警弹出提示（AlertToasts，跟应用里同一个组件），读写的是测试台里扮演 Agent 的那个控制器的告警与告警设置
// （panelHarness.toastPrefs 改设置、fireAlert 建一条告警并记一次触发）。
// settingsDock=on：面板请求打开设置（ctx.openSettings / toggleSettings）时真的在面板右边停靠出设置栏（跟应用里同一个组件 DockLayout），不开时什么也不做。
// 主体照应用一样包在错误边界里；window.harnessCrash 为真（或是面板 id 的列表）时主体渲染时抛错（测错误边界）。
// 联动组内同步（十字线、时间）要两张图：peer 是第二个面板的覆盖项（JSON：symbol、settings、group），面板 id 是 harness2，
// 画在 #pane2；sync 是同步开关的初始值（JSON，例：{"crosshair":true}），运行中用 panelHarness.setSync 改。
// 两个面板之间走宿主的 link 通道（跟应用同一份 createLinkBus），谁跟谁一组、开关开没开在这里定。

const params = new URLSearchParams(location.search)
const kind = (params.get('kind') ?? 'smartTape') as PanelKind
const symbol = params.get('symbol')
// 图上的按钮跟着指针出没，截图会随指针在不在图上变：图表面板默认不挂，测按钮的用例自己在 settings 里打开（navButtons、paneButtons）。
const settings = {
  ...(kind === 'chart' ? { navButtons: 'hidden', paneButtons: 'hidden' } : {}),
  ...(JSON.parse(params.get('settings') ?? '{}') as Settings),
}
const columns = JSON.parse(params.get('columns') ?? '[]') as ColumnState[]
const layers = JSON.parse(params.get('layers') ?? '[]') as Layer[]
const connected = params.get('connect') !== 'off'
// connections=（JSON 数组）覆盖已连接的数据源（币安的用例连 service:binance）；运行中用 panelHarness.setConnection 开关，等于连接窗里的开关。
// linked=off：服务连着（有车道、报数据源），但一个数据源都没连（首屏的样子，测「一键连接」）。
const connections =
  connected && params.get('linked') !== 'off'
    ? (JSON.parse(params.get('connections') ?? '["service:sim"]') as string[])
    : []
const group = (params.get('group') ?? null) as LinkGroup | null
const showToolbar = params.get('toolbar') === 'on'
const showSearch = params.get('search') === 'on'
const showSettings = params.get('settingsDock') === 'on'
const showToasts = params.get('toasts') === 'on'
const showAgentUi = params.get('agentUi') === 'on'
// 显示时区固定：不给就是 UTC（不靠机器或浏览器的时区，截图里的时间才不随机器变）；displayZone=Asia/Shanghai 这样的地址参数改它，
// 运行中用 panelHarness.setDisplayZone。
const initialZone: DisplayZone = params.has('displayZone') ? decodeDisplayZone(params.get('displayZone')) : 'utc'
const width = Number(params.get('width') ?? 480)
const height = Number(params.get('height') ?? 320)
type PanelInit = {
  id: string
  /** 这张台上的面板种类；第二个面板可以是别的种类（peer.kind，例：回放交易旁边放下单面板）。 */
  kind: PanelKind
  symbol: string | null
  settings: Settings
  layers: Layer[]
  group: LinkGroup | null
  width: number
  height: number
}
const peer = JSON.parse(params.get('peer') ?? 'null') as {
  kind?: PanelKind
  symbol?: string | null
  settings?: Settings
  group?: LinkGroup | null
} | null
const panels: PanelInit[] = [
  { id: 'harness', kind, symbol, settings, layers, group, width, height },
  ...(peer
    ? [
        {
          id: 'harness2',
          kind: peer.kind ?? kind,
          symbol: peer.symbol === undefined ? symbol : peer.symbol,
          settings: peer.kind && peer.kind !== kind ? (peer.settings ?? {}) : { ...settings, ...peer.settings },
          layers: [],
          group: peer.group === undefined ? group : peer.group,
          width,
          height,
        },
      ]
    : []),
]
const SYNC_OFF: Record<SyncFlag, boolean> = {
  interval: false,
  sector: false,
  tradeDate: false,
  crosshair: false,
  time: false,
}
// 画图跟同步方式（#694）：并排的图放进一个小工作区，存画图、换同步方式走应用的 writeDrawings / setDrawingSync，
// 每张图读自己那一份（跟应用的控制器一样）。
const drawingLayout = emptyLayout()
drawingLayout.panes[0] = {
  ...drawingLayout.panes[0],
  widgets: panels.map((item) => ({
    id: item.id,
    kind: item.kind,
    symbol: item.symbol,
    group: item.group,
    config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
  })),
  activeWidgetIndex: 0,
}
const drawingStore = createStore<WorkspaceState>({
  version: WORKSPACE_VERSION,
  activeWorkspaceId: 'harness',
  workspaces: [
    { id: 'harness', name: 'harness', market: 'all', layout: drawingLayout, pinned: [], sync: { ...SYNC_OFF } },
  ],
})
// 撤销与重做（#696）：照应用的控制器，每个面板一份历史，记哪一部分、怎么换回都用 undo.ts 的同一套函数。
const histories = new Map<string, History>()
const historyStore = createStore<Record<string, { undo: number; redo: number }>>({})
const setHistory = (id: string, history: History) => {
  histories.set(id, history)
  historyStore.setState((current) => ({ ...current, [id]: { undo: history.undo.length, redo: history.redo.length } }))
}
/** 动作进历史（不进的不记）；放在组件外，取时间不算渲染里的副作用。 */
function recordAction(id: string, action: PanelAction, instance: PanelInstance, keep: readonly string[]) {
  const recorded = entryFor(action, instance, keep)
  if (recorded) setHistory(id, record(histories.get(id) ?? EMPTY_HISTORY, recorded.entry, recorded.key, Date.now()))
}
const widgetDrawings = (state: WorkspaceState, id: string) =>
  state.workspaces[0].layout.panes.flatMap((pane) => pane.widgets).find((widget) => widget.id === id)?.drawings
const syncStore = createStore<Record<SyncFlag, boolean>>({
  ...SYNC_OFF,
  ...(JSON.parse(params.get('sync') ?? '{}') as Partial<Record<SyncFlag, boolean>>),
})
const link = createLinkBus((from, flag) => {
  const mine = panels.find((item) => item.id === from)
  if (!mine || mine.group === null || (flag !== null && !syncStore.state[flag])) return []
  return panels.filter((item) => item.id !== from && item.group === mine.group).map((item) => item.id)
})

type DiscoverWindow = Window & { katanaDiscover?: () => Promise<ServiceEndpoint | null> }

// 经本机服务：主线程的链路与 Worker 的链路各连各的（跟应用一样）。服务的地址不走开发服务器的交接文件（那个文件本机服务的
// 另一组用例在用），由测试经 window.katanaDiscover 交出（真服务进程的地址，测试拨的车道的 token），其余——健康检查、
// 换票据、WebSocket、断线重连——都是真的。组件工作台（workbench.html，pnpm dev:workbench）里没有测试，才退回开发服务器的交接文件。
const discover = async () => {
  const fromTest = (window as DiscoverWindow).katanaDiscover
  return fromTest ? await fromTest() : discoverEndpoint()
}
const serviceMonitor = connected
  ? createLocalServiceMonitor({
      intervalMs: 300,
      timeoutMs: 1000,
      available: () => true,
      discover,
    })
  : null
const serviceFeeds = serviceMonitor && startServiceFeeds(serviceMonitor)
// 应用里品种目录由开着的面板拉（useDirectory），回放账户的合约规格就读它；测试台不一定挂着带品种的面板（例：只有一张交易表），
// 所以服务的数据源清单一到就把目录拉好。
if (connected)
  serviceSources.subscribe(() => {
    // 按连着的数据源拉；linked=off 时面板一个都没连，目录照「连着 service:sim」拉：测试台的就绪判断与回放账户的合约规格都要目录。
    if (serviceSources.list().length > 0) loadDirectory(connections.length > 0 ? connections : ['service:sim'])
  })
const paintWorker =
  params.get('paint') === 'worker'
    ? new Worker(new URL('../../src/paint-worker.ts', import.meta.url), { type: 'module' })
    : null
/** 画图 Worker 里没接住的错（经服务收行情断线重连时不该有）：Worker 发回的 worker-error，和 Worker 对象上的 error。 */
const workerErrors: string[] = []
if (paintWorker) {
  // 跟应用一样记进日志（#748）。
  attachWorkerLogging(paintWorker, 'paint', log)
  paintWorker.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (isWorkerError(data)) workerErrors.push(data.message)
  })
  paintWorker.addEventListener('error', (event) => workerErrors.push(event.message))
  paintWorker.addEventListener('messageerror', () => workerErrors.push('messageerror'))
  serviceFeeds?.attach(paintWorker)
}

const listeners: ((event: MessageEvent<FromPaint>) => void)[] = []
const scheduler = new PaintScheduler(
  (callback) => {
    requestAnimationFrame(() => callback())
  },
  () => performance.now(),
)
const paintHost = createPaintHost({
  painters: PAINTERS,
  source: (id) => {
    const source = sourceById(id)
    return source && { feed: source.feed(), now: source.now }
  },
  scheduler,
  // Worker 的回报是异步到的，这里也排到下一个微任务，免得画家在挂上的那一刻就回调到 React 的渲染里。
  post: (message) =>
    queueMicrotask(() => {
      for (const listener of listeners) listener({ data: message } as MessageEvent<FromPaint>)
    }),
  stage: (onReady, onError) => new GpuStage(onReady, onError),
  now: () => performance.now(),
})
const port: PaintPort = paintWorker ?? {
  postMessage: (message) => paintHost.handle(message),
  addEventListener: (_type, listener) => {
    listeners.push(listener)
  },
}
// 订单流 Worker 的宿主也跑在页面里（时间同样由 page.clock 管）；回报照样排到微任务。
// 跟应用一样：开发里 window.katanaPaint 读画图 Worker 里量的「标脏到画完」（docs/contributing/testing.md）。
const paintClient = createPaintClient(port)
Object.assign(window, { katanaPaint: paintClient })
// 市场深度的画法交给页面里的测试用（e2e/dom-contrast.spec.ts 把真的 drawDom 画到一块真画布上读像素）：打包产物里不能像开发服务器那样动态引源码路径。
Object.assign(window, { harnessDomDraw: domDraw })
const flowListeners: ((event: MessageEvent<FromFlow>) => void)[] = []
const flowHost = createFlowHost({
  source: (id) => {
    const source = sourceById(id)
    return source && { feed: source.feed(), now: source.now }
  },
  post: (message) =>
    queueMicrotask(() => {
      for (const listener of flowListeners) listener({ data: message } as MessageEvent<FromFlow>)
    }),
  env: {
    clock: () => performance.now(),
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
    wait: waitFor,
  },
})
const flowPort: FlowPort = {
  postMessage: (message) => flowHost.handle(message),
  addEventListener: (_type, listener) => {
    flowListeners.push(listener)
  },
}

type HarnessWorkspace = { id: string; name: string; widgets: PanelInstance[] }
// 测试台自己的工作区（id harness）：放着台上的面板（全部图表的回放要看同一个工作区里的图）和存着的回放会话。
const ownWorkspace: {
  id: string
  name: string
  drawingSync?: WorkspaceState['workspaces'][number]['drawingSync']
  layout: { panes: { widgets: PanelInstance[] }[] }
  replay: ReplaySave | null
} = {
  id: 'harness',
  name: '测试台',
  layout: {
    panes: [
      {
        widgets: panels.map((init) => ({
          id: init.id,
          kind: init.kind,
          symbol: init.symbol,
          group: init.group,
          config: {
            settings: init.settings,
            columns,
            toolbar: { hidden: [], order: [] },
            layers: init.layers,
            template: null,
          },
        })),
      },
    ],
  },
  replay: null,
}
const workspaces = [
  ...((window as { harnessWorkspaces?: HarnessWorkspace[] }).harnessWorkspaces ?? []).map(({ id, name, widgets }) => ({
    id,
    name,
    layout: { panes: [{ widgets }] },
    replay: null as ReplaySave | null,
  })),
  ownWorkspace,
]
// 自选列表、告警、别的面板的图层照应用一样走同一个纯函数，改了就更新这份（不存）。
/** 我的脚本的编号（存一个加一）。 */
let savedScripts = 0
let savedScreens = 0
// 告警：假本机服务（带 harnessAlerts 给的初始告警簿），页面里的告警镜像读它；面板与控制器的 alertAction 都经它。
const alertService = createFakeAlertService()
alertService.set(decodeAlerts((window as { harnessAlerts?: unknown }).harnessAlerts))
Object.assign(monitorClient, { act: alertService.act, alerts: alertService.read })
alertMirror.start()
const store = createStore({
  prefs: {
    indicatorFavorites: [] as string[],
    symbolFavorites: [] as string[],
    indicatorRecents: [] as string[],
    recentSymbols: [] as string[],
    quickSearchRecents: [] as string[],
    timeframeFolds: [] as string[],
    customIntervals: [] as string[],
    connections: connections.reduce(
      (list, id) =>
        withSourceOn(list, id, true, () =>
          newConnection({ id: id.slice('service:'.length), provider: id.slice('service:'.length) }),
        ),
      [] as Connection[],
    ),
    datasetSources: {} as Record<string, string>,
    agent: decodeAgentPref((window as { harnessAgent?: unknown }).harnessAgent),
    agentPermissions: EMPTY_PERMISSIONS,
    watchlists: decodeWatchlists((window as { harnessWatchlists?: unknown }).harnessWatchlists),
    alertPrefs: decodeAlertPrefs((window as { harnessAlertPrefs?: unknown }).harnessAlertPrefs),
    targets: [] as TargetPortfolio[],
    sound: DEFAULT_SOUND,
    soundEvents: DEFAULT_SOUND_EVENTS,
    voice: DEFAULT_VOICE_PREFS,
    // 面板测试台从 Console 起步：大多数用例断言的是 Console 的色值与样式。默认主题是 Graphite（#1775），
    // Graphite 由主题、涨跌颜色、对比度这几份用例切过去测。
    appearance: { ...DEFAULT_APPEARANCE, theme: 'console' } as Appearance,
    confirmAbove: '',
    nativeBracketAttach: true,
    tradeAccount: '',
    closeMute: null,
    workspaceTourSeen: false,
    displayZone: initialZone,
    hotkeys: {},
    language: 'zh-CN' as const,
    translations: {},
    translate: { interface: true, tooltip: true, newdata: true },
    agentReplyLanguage: 'follow' as const,
    inspect: false,
    replayTemplates: [] as ReplayTemplate[],
    indicatorTemplates: [] as IndicatorTemplate[],
    scripts: [] as SavedScript[],
    myTools: [] as MyTool[],
    userPages: [] as UserPage[],
    drawingTools: EMPTY_DRAWING_TOOLS,
    symbolNotes: {} as SymbolNotes,
    screens: [] as Screen[],
  },
  workspace: { workspaces },
})
// 根节点没写 data-theme 时 tokens.css 的 :root 就是默认主题 Graphite，所以起步的 Console 要把属性写上。
applyAppearance(document.documentElement, store.state.prefs.appearance, false)
// 画图与同步方式也照样放进宿主的工作区：图表照应用一样从宿主的工作区读同步范围里的画图（kit/drawing-scope.ts）。
const mirrorDrawings = () =>
  store.setState((state) => ({
    ...state,
    workspace: {
      workspaces: state.workspace.workspaces.map((item) =>
        item.id !== ownWorkspace.id
          ? item
          : {
              ...item,
              drawingSync: drawingStore.state.workspaces[0].drawingSync,
              layout: {
                panes: item.layout.panes.map((pane) => ({
                  widgets: pane.widgets.map((widget) => {
                    const { drawings: _old, ...rest } = widget
                    const drawings = widgetDrawings(drawingStore.state, widget.id)
                    return drawings ? { ...rest, drawings } : rest
                  }),
                })),
              },
            },
      ),
    },
  }))
mirrorDrawings()
drawingStore.subscribe(mirrorDrawings)
// 偏好里的显示时区照应用一样镜像到 src/time（应用里是 followDisplayZone；测试台的画家跑在页面线程里，用同一份镜像）。
setDisplayZone(initialZone)
store.subscribe(() => setDisplayZone(store.state.prefs.displayZone))
const setPrefs = (patch: Partial<(typeof store.state)['prefs']>) =>
  store.setState((state) => ({ ...state, prefs: { ...state.prefs, ...patch } }))
// 台账在测试台里只放内存（不存），动作照应用一样走同一个入口。
// ledger=idb：用应用里那套真的 IndexedDB 台账（测「刷新后还在」；每个用例是全新的浏览器上下文，库是空的）。
const ledger =
  params.get('ledger') === 'idb'
    ? createBrowserLedger().ledger
    : createLedger({ open: () => Promise.resolve(createMemoryPort()), log })
// 交易（决策记录 0029）：网关、风控、回放场所都在本机服务里（测试车道自己的内存库），页面里只有发命令的执行客户端，
// 经跟行情同一条主线程链路。window.katana 是 Agent 的接口，harness.execution 扮演「人」（开回放账户、接受待确认订单、开关交易锁）。
const memoryStorage = new Map<string, string>()
const storagePort = {
  getItem: (key: string) => memoryStorage.get(key) ?? null,
  setItem: (key: string, value: string) => void memoryStorage.set(key, value),
}
const execution = createExecutionClient({
  link: serviceLink.link,
  ledger,
  hints: { specFor: appSpecFor, fidelity: appFidelity },
})
const agentController = createConsoleController(storagePort, ledger, execution)
installAgentBridge(agentController)
// Agent 读数据集按控制器自己偏好里开着的连接选来源（跟应用一样，同一个控制器）：这个控制器与面板用的 store 是两份，
// 让它跟面板连着同一批数据源，会话里读 A 股数据集（#2378）才读得到。
agentController.receiveConnections(store.state.prefs.connections)
// 测试里扮演 Agent 的句柄：每项资源开到最宽（订单、台账补录最高先问）。权限本身的用例在 agent-permissions.spec.ts。
Object.assign(window, { agent: connectTestAgent(agentController, { name: 'e2e' }) })
// 连 Agent 时控制器写了「新的 Agent 连上来」等日志；日志面板的测试要从空日志起步。
log.clear()
const openedJournal: string[] = []
const shownPanels: string[] = []
const placedPanels: { beside: string; kind: string; settings: Record<string, unknown> }[] = []
const askedAgent: (string | null)[] = []
// A 股看板的稿件（#1802）：默认只放内存；briefs=idb 存进真的 IndexedDB（测「接受后刷新还在」）。
// 取数按测试台的连接与数据集来源（跟应用的控制器同一条路）。
const briefs = createBriefBook({
  ...(params.get('briefs') === 'idb' ? { port: idbBriefPort() } : {}),
  lookup: (dataset) => {
    const { connections, datasetSources } = store.state.prefs
    const provider = datasetProvider(dataset, openSourceIds(connections), datasetSources)
    return provider ? { spec: provider.spec, query: (params, signal) => provider.query(dataset, params, signal) } : null
  },
})
const ticketPrices = createTicketPriceInbox()
const host: PanelHost = {
  ticketPrices,
  openOrderTicket: (_, quote) => {
    shownPanels.push('orderTicket')
    const ticket = panels.find((panel) => panel.kind === 'orderTicket')
    if (ticket)
      ticketPrices.send(ticket.id, quote, () => ticket.symbol === quote.instrument && ticket.group === quote.group)
    return { ok: true, id: ticket?.id }
  },
  store,
  ledger,
  briefs,
  execution,
  ledgerAction: (action, origin = 'ui') => ledgerOutcome(ledger.action(action, origin)),
  riskAction: (action) => execution.risk.action(action),
  // 第二个面板正好是这种时把它当成「已有的那个」（报告格子点「回复」接着改对话面板的会话，#662）。
  showScriptPanel: (_chart, kind) => host.showPanel(kind),
  showPanel: (kind) => {
    shownPanels.push(kind)
    return panels[1]?.kind === kind ? { ok: true, id: panels[1].id } : { ok: true }
  },
  revealWidget: async () => ({ ok: false, message: 'harness: no workspaces' }),
  showAlertOnChart: () => ({ ok: true }),
  askAgent: (text) => {
    askedAgent.push(text)
    return { ok: true }
  },
  // 多股对比（#3005）要开新工作区，测试台只有一个面板没有工作区：照实回没做成。
  openCompare: () => ({ ok: false, message: 'harness: no workspaces' }),
  placePanel: (beside, kind, settings = {}) => {
    placedPanels.push({ beside, kind, settings })
    return { ok: true, id: `placed-${placedPanels.length}` }
  },
  toggleIndicatorFavorite: () => {},
  // 回放模板照应用一样走同一个纯函数改偏好（只在页面里，不存）。
  saveReplayTemplate: (template) => {
    const next = upsertReplayTemplate(store.state.prefs.replayTemplates, template)
    if (!next) return { ok: false, message: 'full' }
    setPrefs({ replayTemplates: next })
    return { ok: true }
  },
  // 画图工具的个人设置照应用一样走同一个纯函数（只在页面里，不存）。
  drawingToolsAction: (action) =>
    setPrefs({ drawingTools: applyDrawingToolAction(store.state.prefs.drawingTools, action) }),
  saveStrategyLayer: async (chart, id, script, isCurrent) => {
    const layer = chart.config.layers.find((item) => item.id === id)
    const file = store.state.prefs.scripts.find((item) => item.id === layer?.scriptId)
    if (!layer || !isCurrent() || (layer.scriptId && file?.script !== layer.script))
      return { ok: false, message: '脚本已改' }
    const result = host.panelAction(chart.id, { type: 'layer', id, script })
    if (result.ok && file)
      setPrefs({ scripts: store.state.prefs.scripts.map((item) => (item === file ? { ...file, script } : item)) })
    return result
  },
  scriptLibraryAction: async (action) => {
    const result = applyScriptLibraryAction(store.state.prefs.scripts, action, () => `s-${++savedScripts}`)
    if (!result.ok) return result
    setPrefs({ scripts: result.list })
    if (result.removed) return { ok: true, removed: result.removed }
    return result.id ? { ok: true, id: result.id } : { ok: true }
  },
  myToolAction: (action) => {
    const outcome = applyMyToolAction(store.state.prefs.myTools, action, () => String(++savedScripts).padStart(5, '0'))
    if (!outcome.result.ok) return outcome.result
    setPrefs({ myTools: outcome.list })
    return outcome.result
  },
  userPageAction: (action) => {
    const outcome = applyUserPageAction(
      store.state.prefs.userPages,
      action,
      () => String(++savedScripts).padStart(5, '0'),
      Date.now(),
    )
    if (outcome.list !== store.state.prefs.userPages) setPrefs({ userPages: outcome.list })
    return outcome.result
  },
  screenAction: (action) => {
    const result = applyScreenAction(store.state.prefs.screens, action, () => `scr-${++savedScreens}`)
    if (!result.ok) return result
    setPrefs({ screens: result.list })
    return result.id ? { ok: true, id: result.id } : { ok: true }
  },
  removeReplayTemplate: (name) =>
    setPrefs({ replayTemplates: store.state.prefs.replayTemplates.filter((item) => item.name !== name) }),
  setConfirmAbove: (value) => setPrefs({ confirmAbove: value }),
  setNativeBracketAttach: (on) => setPrefs({ nativeBracketAttach: on }),
  setTradeAccount: (id) => setPrefs({ tradeAccount: id }),
  // 连接照应用一样改偏好里的连接（只在页面里，不存）。
  setConnection: (id, on) => {
    const { connections } = store.state.prefs
    if (openSourceIds(connections).includes(id) !== on)
      setPrefs({
        connections: withSourceOn(connections, id, on, () =>
          newConnection({ id: id.slice('service:'.length), provider: id.slice('service:'.length) }),
        ),
      })
  },
  connectionAction: (action) => {
    const result = applyConnectionAction(store.state.prefs.connections, action)
    if (result.ok) setPrefs({ connections: result.connections })
    return result.ok ? { ok: true } : { ok: false, message: result.message }
  },
  setDisplayZone: (zone) => {
    const next = parseDisplayZone(zone)
    if (next !== null) setPrefs({ displayZone: next })
  },
  // 周期面板的偏好照应用一样改（折叠的节、自定义的周期），只在页面里，不存。
  toggleTimeframeFold: (section) => {
    const { timeframeFolds } = store.state.prefs
    setPrefs({
      timeframeFolds: timeframeFolds.includes(section)
        ? timeframeFolds.filter((item) => item !== section)
        : [...timeframeFolds, section],
    })
  },
  addCustomInterval: (key) => {
    const { customIntervals } = store.state.prefs
    if (!customIntervals.includes(key) && customIntervals.length < MAX_CUSTOM_INTERVALS)
      setPrefs({ customIntervals: [...customIntervals, key] })
  },
  removeCustomInterval: (key) =>
    setPrefs({ customIntervals: store.state.prefs.customIntervals.filter((item) => item !== key) }),
  watchlistAction: (action) => {
    const { lists, result } = applyWatchlistAction(
      store.state.prefs.watchlists,
      action,
      () => `w-${Math.random().toString(36).slice(2, 10)}`,
    )
    store.setState((state) => ({ ...state, prefs: { ...state.prefs, watchlists: lists } }))
    return result
  },
  setSymbolNote: (symbol, text) => {
    const next = writeSymbolNote(store.state.prefs.symbolNotes, symbol, text)
    if (typeof next === 'string') return { ok: false, message: next }
    setPrefs({ symbolNotes: next })
    return { ok: true }
  },
  targetAction: (action) => {
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const { targets, result } = applyTargetAction(store.state.prefs.targets, action, {
      facts: (id) => {
        const account = accounts.find((entry) => entry.id === id)
        return account ? { currency: account.currency, source: account.source } : undefined
      },
      newId: () => `t-${Math.random().toString(36).slice(2, 10)}`,
      now: () => Date.now(),
    })
    store.setState((state) => ({ ...state, prefs: { ...state.prefs, targets: [...targets] } }))
    return result
  },
  // 告警在本机服务里（决策记录 0041）：测试台换成假服务（alertService），面板读的是页面里的告警镜像。
  alertAction: (action) => agentController.alertAction(action),
  // 「Agent · 未核对」（#712）在完整界面里测（agent-verify.spec.ts）；测试台的面板不带 Agent 标记。
  verifyAgentWork: () => ({ ok: false, message: '测试台没有 Agent 标记' }),
  // 测试台只认图层的开关与删除（告警面板、对象树面板发这个）。
  panelAction: (widgetId, action) => {
    if (action.type === 'replaySession') {
      store.setState((state) => ({
        ...state,
        workspace: {
          workspaces: state.workspace.workspaces.map((item) =>
            item.layout.panes.some((pane) => pane.widgets.some((widget) => widget.id === widgetId))
              ? { ...item, replay: action.session }
              : item,
          ),
        },
      }))
      return { ok: true }
    }
    if (action.type === 'symbol' || action.type === 'set') {
      // 全部图表的「继续」把别的图的品种与周期换回去：改台上那张图自己的状态，也改工作区里存着的那份（算回放周期要读它）。
      const apply = appliers.get(widgetId)
      if (!apply) return { ok: false, message: '面板不存在' }
      apply(action)
      store.setState((state) => ({
        ...state,
        workspace: {
          workspaces: state.workspace.workspaces.map((item) => ({
            ...item,
            layout: {
              panes: item.layout.panes.map((pane) => ({
                widgets: pane.widgets.map((entry) =>
                  entry.id !== widgetId
                    ? entry
                    : action.type === 'symbol'
                      ? { ...entry, symbol: action.symbol }
                      : {
                          ...entry,
                          config: {
                            ...entry.config,
                            settings: { ...entry.config.settings, [action.key]: action.value },
                          },
                        },
                ),
              })),
            },
          })),
        },
      }))
      return { ok: true }
    }
    if (action.type === 'addLayer') {
      // 对话里的脚本卡「加到图上」：改工作区里存着的那张图；台上挂着的（peer）照应用一样跟着加。
      const widget = store.state.workspace.workspaces
        .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
        .find((item) => item.id === widgetId)
      if (!widget) return { ok: false, message: '面板不存在' }
      // 编号跟台上的面板加图层同一个计数（applyOwn 里 +1），两边对得上。
      const id = `added-${addedLayers + 1}`
      const config = addLayer(widget.config, action.ref, id, action.params, action.script)
      if (typeof config === 'string') return { ok: false, message: config }
      store.setState((state) => ({
        ...state,
        workspace: {
          workspaces: state.workspace.workspaces.map((item) => ({
            ...item,
            layout: {
              panes: item.layout.panes.map((pane) => ({
                widgets: pane.widgets.map((entry) => (entry.id === widgetId ? { ...entry, config } : entry)),
              })),
            },
          })),
        },
      }))
      const apply = appliers.get(widgetId)
      if (apply) apply(action)
      else addedLayers++
      return { ok: true, id }
    }
    if (action.type !== 'layer') return { ok: false, message: '测试台只认图层、回放会话、品种与设置' }
    const widget = store.state.workspace.workspaces
      .flatMap((item) => item.layout.panes[0].widgets)
      .find((item) => item.id === widgetId)
    if (!widget) return { ok: false, message: '面板不存在' }
    const config = updateLayer(widget.config, action.id, action)
    if (typeof config === 'string') return { ok: false, message: config }
    // 台上的面板（对象树改图表的图层）照应用一样跟着变。
    appliers.get(widgetId)?.(action)
    store.setState((state) => ({
      ...state,
      workspace: {
        workspaces: state.workspace.workspaces.map((item) => ({
          ...item,
          layout: {
            panes: item.layout.panes.map((pane) => ({
              widgets: pane.widgets.map((entry) => (entry.id === widgetId ? { ...entry, config } : entry)),
            })),
          },
        })),
      },
    }))
    return { ok: true }
  },
  link,
  stockPreview: createStockPreview(),
}
/** 面板发出的修改与对话框请求，按顺序记下来给测试读；换品种、改设置、改图层照应用一样生效。 */
const actions: PanelAction[] = []
const dialogs: ShellDialog[] = []
/** 面板菜单点「克隆面板」时记下的那一份：测试台没有真的格子，真的克隆（新格子、同品种同设置）在 workspace 的单测里。 */
const clones: { kind: PanelKind; symbol: string | null; settings: Settings; layers: Layer[] }[] = []
/** 运行中加的图层的编号（图层 id 要唯一）。 */
let addedLayers = 0
/** 每张台上面板自己改品种与设置的入口，按面板 id。 */
const appliers = new Map<string, (action: PanelAction) => void>()

/** 测试里改设置的入口（Harness 挂上后才有）。 */
let patchSettings: ((patch: Settings) => void) | null = null

function Harness({ init }: { init: PanelInit }) {
  const [state, setState] = useState({
    symbol: init.symbol,
    settings: init.settings,
    layers: init.layers,
    columns: columns as readonly ColumnState[],
  })
  const [dialog, setDialog] = useState<{ name: string; params: unknown } | null>(null)
  const [search, setSearch] = useState<Extract<ShellDialog, { type: 'instruments' }> | null>(null)
  /** 设置栏看哪一页（null 是关着）与拖出来的宽度；跟应用里 store 的 settingsDock、面板的 dockWidth 一样。 */
  const [dockTarget, setDockTarget] = useState<string | null>(null)
  const [dockWidth, setDockWidth] = useState<number | undefined>(undefined)
  /** 设置栏打开那一刻的设置与图层（store 里 settingsDock.snapshot 的对应物，「撤销本次修改」换回它）。 */
  const [dockSnapshot, setDockSnapshot] = useState<{ settings: Settings; layers: Layer[] } | null>(null)
  const sync = useSelector(syncStore)
  const drawings = useSelector(drawingStore, (current) => widgetDrawings(current, init.id))
  const drawingSync = useSelector(drawingStore, (current) => drawingSyncOf(current.workspaces[0]))
  const depth = useSelector(historyStore, (current) => current[init.id])
  const applyOwn = (action: PanelAction) => {
    if (action.type === 'symbol') setState((current) => ({ ...current, symbol: action.symbol }))
    if (action.type === 'set')
      setState((current) => ({ ...current, settings: { ...current.settings, [action.key]: action.value } }))
    // 指标库对话框点「添加」、对话里脚本卡的「加到图上」发的都是它；跟应用的控制器一样走 kit 的 addLayer。
    if (action.type === 'addLayer')
      setState((current) => {
        const config = addLayer(
          { ...instance.config, layers: current.layers },
          action.ref,
          `added-${++addedLayers}`,
          action.params,
          action.script,
        )
        return typeof config === 'string' ? current : { ...current, layers: config.layers }
      })
    if (action.type === 'layer')
      setState((current) => {
        const config = updateLayer({ ...instance.config, layers: current.layers }, action.id, action)
        return typeof config === 'string' ? current : { ...current, layers: config.layers }
      })
    // 列的显隐、宽度、顺序：跟应用的控制器一样走 kit 的 updateColumn / moveColumn（筛选器的列组合一次发好几条）。
    if (action.type === 'column' || action.type === 'moveColumn')
      setState((current) => {
        const base = { ...instance.config, columns: [...current.columns] }
        const config =
          action.type === 'column'
            ? updateColumn(spec.columns, base, action.id, action)
            : moveColumn(spec.columns, base, action.id, action.to)
        return typeof config === 'string' ? current : { ...current, columns: config.columns }
      })
  }
  // 指标模板照应用的控制器一样走 kit 的纯函数：存、删改偏好（只在页面里，不存），套用换掉这张图的指标。
  const indicatorTemplate = (action: Extract<PanelAction, { type: 'indicatorTemplate' }>): ActionResult => {
    const isIndicator = specFor(init.kind).indicatorLayers
    if (!isIndicator) return { ok: false, message: '这种面板没有指标' }
    const list = store.state.prefs.indicatorTemplates
    if (action.op === 'save') {
      const next = saveIndicatorTemplate(list, action.name, templateLayers(state.layers, isIndicator))
      if (typeof next === 'string') return { ok: false, message: next }
      setPrefs({ indicatorTemplates: next })
      return { ok: true }
    }
    const template = list.find((item) => item.name === action.name)
    if (!template) return { ok: false, message: `没有指标模板「${action.name}」` }
    if (action.op === 'delete') {
      setPrefs({ indicatorTemplates: list.filter((item) => item !== template) })
      return { ok: true }
    }
    const config = applyIndicatorTemplate(instance.config, template, isIndicator, () => `added-${++addedLayers}`)
    if (typeof config === 'string') return { ok: false, message: config }
    setState((current) => ({ ...current, layers: config.layers }))
    return { ok: true }
  }
  useEffect(() => {
    appliers.set(init.id, applyOwn)
    return () => {
      appliers.delete(init.id)
    }
  })
  // 改设置的入口只给第一个面板（并排两张图时，第二张不覆盖它）。
  useEffect(() => {
    if (init.id !== 'harness') return
    patchSettings = (patch) => setState((current) => ({ ...current, settings: { ...current.settings, ...patch } }))
    return () => {
      patchSettings = null
    }
  }, [init.id])
  const spec = specFor(init.kind)
  const instance: PanelInstance = {
    id: init.id,
    kind: init.kind,
    symbol: state.symbol,
    group: init.group,
    ...(dockWidth === undefined ? {} : { dockWidth }),
    ...(drawings ? { drawings } : {}),
    config: {
      settings: state.settings,
      columns: [...state.columns],
      toolbar: { hidden: [], order: [] },
      layers: state.layers,
      template: null,
    },
  }
  const docked = showSettings && init.id === 'harness'
  const dispatch: PanelContext['dispatch'] = (action) => {
    // 设置栏的开关与宽度是界面状态，不记进「面板发出的修改」（那份记录给测试断言面板改了什么）。
    if (action.type === 'settingsRevert') {
      if (!docked || !dockSnapshot) return { ok: false, message: '设置栏没开着' }
      setState((current) => ({ ...current, settings: dockSnapshot.settings, layers: dockSnapshot.layers }))
      return { ok: true }
    }
    if (action.type === 'settings' || action.type === 'settingsWidth') {
      if (!docked) return { ok: true }
      if (action.type === 'settingsWidth') setDockWidth(clampDockWidth(action.width))
      else {
        const objects = settingsObjects(spec, instance.config, (layer) => spec.layerName?.(layer) ?? layer.ref)
        const next = nextSettingsTarget(objects, dockTarget, action)
        if (dockTarget === null && next !== null) setDockSnapshot({ settings: state.settings, layers: state.layers })
        setDockTarget(next)
      }
      return { ok: true }
    }
    actions.push(action)
    // 跟应用的控制器一样：换品种记进个人偏好的「最近品种」。
    if (action.type === 'symbol')
      setPrefs({ recentSymbols: recordSymbolChange(store.state.prefs.recentSymbols, action.symbol) })
    if (action.type === 'undo' || action.type === 'redo') {
      const stepped = step(histories.get(init.id) ?? EMPTY_HISTORY, action.type, instance)
      if (!stepped) return { ok: false, message: '没有可撤销的' }
      const entry = stepped.entry
      if (entry.type === 'drawings') {
        const next = writeDrawings(drawingStore.state, init.id, entry.symbol, entry.drawings)
        if (next) drawingStore.setState(() => next)
      } else if (entry.type === 'settings')
        setState((current) => ({ ...current, settings: restoredSettings(entry, current.settings) }))
      else setState((current) => ({ ...current, layers: [...entry.layers] }))
      setHistory(init.id, stepped.history)
      return { ok: true }
    }
    recordAction(
      init.id,
      action,
      instance,
      spec.fields.filter((field) => field.sync === 'interval').map((field) => field.key),
    )
    if (action.type === 'indicatorTemplate') return indicatorTemplate(action)
    if (action.type === 'replaySession') host.panelAction(init.id, action)
    if (action.type === 'sync') syncStore.setState((current) => ({ ...current, [action.flag]: action.value }))
    if (action.type === 'drawings') {
      const next = writeDrawings(drawingStore.state, init.id, action.symbol, action.drawings)
      if (next) drawingStore.setState(() => next)
    }
    if (action.type === 'drawingSync') {
      const next = setDrawingSync(drawingStore.state, 'harness', action.mode)
      if (next) drawingStore.setState(() => next)
    }
    // 改设置、换品种也写进工作区存着的那份：别的面板（回测）从那儿读图表的设置，跟应用一样。
    if (action.type === 'set' || action.type === 'symbol') host.panelAction(init.id, action)
    else applyOwn(action)
    // 联动组的换品种与 showRange：跟应用的控制器一样，同组别的面板跟着换品种，同组的图收到「摆到这一段」。
    if (action.type === 'symbol' && init.group !== null)
      for (const other of panels)
        if (other.id !== init.id && other.group === init.group) appliers.get(other.id)?.(action)
    if (action.type === 'showRange') {
      const message = {
        type: 'show',
        symbol: action.symbol,
        from: action.from,
        to: action.to,
        ...(action.trip ? { trip: action.trip } : {}),
      } as const
      link.deliver(
        panels
          .filter(
            (other) =>
              other.kind === 'chart' && (other.id === init.id || (init.group !== null && other.group === init.group)),
          )
          .map((other) => other.id),
        message,
      )
    }
    // 带同步通道的设置（周期、板块、交易日）：跟应用的控制器一样，同组同种类的另一个面板跟着改，要这个通道的开关开着。
    const channel = action.type === 'set' ? spec.fields.find((field) => field.key === action.key)?.sync : undefined
    if (channel && syncStore.state[channel] && init.group !== null)
      for (const other of panels)
        if (other.id !== init.id && other.group === init.group && other.kind === init.kind)
          appliers.get(other.id)?.(action)
    // 清除筛选这类「这一页恢复默认」：跟应用的控制器一样走 kit 的 resetTab。
    if (action.type === 'resetTab')
      setState((current) => {
        const config = resetTab(spec, { ...instance.config, settings: current.settings }, action.tab)
        return typeof config === 'string' ? current : { ...current, settings: config.settings }
      })
    if (action.type === 'moveLayer')
      setState((current) => {
        const config = moveLayer({ ...instance.config, layers: current.layers }, action.id, action.to)
        return typeof config === 'string' ? current : { ...current, layers: config.layers }
      })
    return { ok: true }
  }
  const ctx: PanelContext = {
    instance,
    workspaceId: 'harness',
    spec,
    settings: resolveSettings(spec, state.settings),
    market: 'all',
    sync,
    drawingSync,
    history: { undo: (depth?.undo ?? 0) > 0, redo: (depth?.redo ?? 0) > 0 },
    dispatch,
    // 单面板的测试页不进全屏。
    pane: { fullscreen: false, toggleFullscreen: () => {} },
    ...settingsOpeners(dispatch),
    settingsDock:
      docked && dockTarget !== null
        ? {
            target: dockTarget,
            changed:
              dockSnapshot !== null &&
              !(sameConfig(dockSnapshot.settings, state.settings) && sameConfig(dockSnapshot.layers, state.layers)),
          }
        : null,
    templates: { items: {}, defaultName: null },
    openTemplates: () => {},
    openDialog: (next) => {
      dialogs.push(next)
      if (showSearch && next.type === 'instruments') setSearch(next)
    },
    openPanelDialog: (name, params) => setDialog({ name, params }),
  }
  // 测试台没有真的格子：面板菜单的窗口级项（克隆……）只记克隆，别的不做。
  const noop = () => {}
  const menu = panelMenuEntries(ctx, {
    catalog: [],
    hasPanel: true,
    add: noop,
    maximize: noop,
    maximized: false,
    canMaximize: true,
    rename: noop,
    replace: noop,
    clone: () => {
      clones.push({
        kind: init.kind,
        symbol: state.symbol,
        settings: structuredClone(state.settings),
        layers: structuredClone(state.layers),
      })
    },
    canClone: true,
    move: noop,
    canMove: { left: false, right: false, up: false, down: false },
    split: noop,
    canSplit: false,
    merge: noop,
    canMerge: { left: false, right: false, up: false, down: false },
    open: noop,
    canOpen: false,
    close: noop,
    canClose: false,
    closeOthers: noop,
    hasOtherPanes: false,
    closeAll: noop,
  })
  const Body = spec.Body
  const Dialog = dialog ? spec.dialogs?.[dialog.name] : undefined
  const body = (
    <PanelBoundary resetKey={state}>
      <Crash id={init.id}>
        <Body ctx={ctx} />
      </Crash>
    </PanelBoundary>
  )
  return (
    <>
      {showToolbar && (
        <header className="kc-panel-header has-toolbar">
          <PanelMenuContext.Provider value={menu}>
            <PanelToolbar ctx={ctx} />
          </PanelMenuContext.Provider>
        </header>
      )}
      {docked ? (
        <DockLayout ctx={ctx} panelName={panelName(init.kind)}>
          {body}
        </DockLayout>
      ) : (
        body
      )}
      {Dialog && <Dialog ctx={ctx} open params={dialog?.params} onClose={() => setDialog(null)} />}
      {showSearch && init.id === 'harness' && (
        <Search
          dialog={search}
          market={searchMarket(search?.symbol, ctx.market)}
          onClose={() => setSearch(null)}
          onPick={(ref) => {
            ctx.dispatch({ type: 'symbol', symbol: ref })
            setSearch(null)
          }}
        />
      )}
    </>
  )
}

/** 品种搜索对话框：目录来自模拟行情，收藏走跟应用同一个纯函数。 */
function Search({
  dialog,
  market,
  onClose,
  onPick,
}: {
  dialog: Extract<ShellDialog, { type: 'instruments' }> | null
  market: SearchMarket
  onClose: () => void
  onPick: (ref: string) => void
}) {
  const favorites = useSelector(store, (state) => state.prefs.symbolFavorites)
  const directory = useDirectory(dialog ? connections : [])
  return (
    <SymbolSearch
      dialog={dialog}
      directory={directory}
      market={market}
      favorites={favorites}
      canCompare={false}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      // 记下搜索窗要打开「连接」窗的哪种方式，测试读它（harness 里没有连接窗）。
      onConnect={() => void ((window as any).searchConnect = { add: false })}
      onAddConnection={(provider) => void ((window as any).searchConnect = { add: true, provider })}
      onFormula={() => {}}
      onRetry={(source) => loadDirectory(connections, true, source)}
      onFavorite={(base) => {
        const next = applySymbolFavoriteAction(store.state.prefs.symbolFavorites, { type: 'toggle', base })
        setPrefs({ symbolFavorites: [...next.favorites] })
      }}
      onPick={onPick}
    />
  )
}

/** 测面板出错用：window.harnessCrash 为真（所有面板）或是面板 id 的列表（只这几个）时，面板主体渲染时抛错（错误边界接住，只这个面板显示错误）。 */
function Crash({ id, children }: { id: string; children: ReactNode }) {
  const crash = (window as { harnessCrash?: boolean | string[] }).harnessCrash
  if (crash === true || (Array.isArray(crash) && crash.includes(id))) throw new Error('测试台让面板抛的错')
  return children
}

// 跟应用一样套 I18nProvider（main.tsx）：搬到 Lingui 的组件（useLingui）在测试台里也要有它。
createRoot(document.getElementById('root')!).render(
  <I18nProvider i18n={i18n}>
    <PaintContext value={paintClient}>
      <FlowContext value={createFlowClient(() => flowPort)}>
        <PanelHostContext value={host}>
          {showToasts && <AlertToasts controller={agentController} />}
          {showAgentUi && (
            <>
              <TrialBar controller={agentController} />
              <PendingQueue controller={agentController} />
            </>
          )}
          <ReplayResultDialog
            execution={execution}
            ledger={ledger}
            onOpenJournal={(accountId) => openedJournal.push(accountId)}
            zoneFor={(instrument) =>
              replayZoneOf(store.state.workspace.workspaces, currentReplay()?.owner ?? null, instrument)
            }
          />
          {/* 个股预览（#2985）：应用里由外壳挂（shell/App.tsx），测试台照挂一个；它要开的连接窗记进 dialogs。 */}
          <StockPreview openDialog={(dialog) => dialogs.push(dialog)} />
          {/* 应用的字体与行高设在 .kc-app 上（base.css），面板里没自己设字体的文字跟着它；测试台也套一层，跟应用里看到的一样。 */}
          <div className="kc-app">
            <div style={{ display: 'flex', flex: 'none', gap: 8 }}>
              {panels.map((init, index) => (
                <div
                  key={init.id}
                  id={index === 0 ? 'pane' : `pane${index + 1}`}
                  className="kc-pane-content"
                  style={{ flex: 'none', width: init.width, height: init.height }}
                >
                  <Harness init={init} />
                </div>
              ))}
            </div>
          </div>
        </PanelHostContext>
      </FlowContext>
    </PaintContext>
  </I18nProvider>,
)

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** settle 最多再等多少帧让图表画出来（约 3 秒）；没有数据的图表不等。 */
const SETTLE_DRAW_FRAMES = 200

const drawn = () =>
  [...liveCharts.values()].every(
    (chart) => chart.mainSeries().bars().length === 0 || chart.visiblePriceRange() !== null,
  )

export type PanelHarness = {
  /**
   * 字体到齐后全部重画一遍，再等两帧：截图前调，画布上的字才是 Inter 而不是后备字体。
   * 有数据的图表还要等到第一次贴合价格轴（真画出来）才返回：页面的帧由测试的假时钟驱动，起步时图表的帧可能排在这两帧后面，
   * 这时读坐标得到的是没贴合的垃圾值（价格轴 0 到 1，纵坐标上千万）。
   */
  settle(): Promise<void>
  /** 面板发出的修改（ctx.dispatch）。 */
  actions: PanelAction[]
  /** 面板请求外壳打开的对话框（ctx.openDialog）。 */
  dialogs: ShellDialog[]
  /** 面板菜单点「克隆面板」时的品种、设置与图层。 */
  clones: { kind: PanelKind; symbol: string | null; settings: Settings; layers: Layer[] }[]
  /** 图表面板的引擎（坐标换算用）；不是图表面板是 undefined。id 不给是第一个面板，第二个是 harness2。 */
  chart(id?: string): ChartApi | undefined
  /** 改联动组内的同步开关（跟联动组菜单的「组内同步」一样是整个工作区的开关）。 */
  setSync(patch: Partial<Record<SyncFlag, boolean>>): void
  /** 给台上某张图换品种（跟面板自己发的 symbol 动作一样生效；不经联动组）。 */
  panelSymbol(symbol: string, id?: string): void
  /** 开关一个数据源的连接（和连接窗里的开关同一个偏好）。 */
  setConnection(id: string, on: boolean): void
  /** 照应用壳层的做法（shell/use-account-names.ts）：服务报的连接行（带 uid）加上给的连接，算出表格里交易所账户的显示名（#1670）。 */
  publishAccountNames(connections: Parameters<typeof buildAccountNames>[0]): Promise<void>
  /** 现在收藏的资产（品种搜索里点过星的）。 */
  symbolFavorites(): string[]
  /** 现在的价格告警（假服务里的那一份，面板改过的也在里面）。 */
  alerts(): AlertBook
  /** 现在的目标组合（面板改过的也在里面）。 */
  targets(): TargetPortfolio[]
  /** 改目标组合（跟面板走同一个入口）：测试里建目标用。 */
  target(action: TargetAction): ActionResult
  /** 改价格告警（跟面板走同一个入口）：测试里在图上现有的价位建告警用。 */
  alert(action: AlertAction): Promise<ActionResult>
  /** 台账（内存里）：交易日志这类读台账的面板，测试往里补录成交、等它就绪用。 */
  ledger: Ledger
  /** 宿主里别的面板现在的图层（面板改过的也在里面），按面板 id。 */
  layers(): Record<string, Layer[]>
  /** 整个页面共用的日志（应用里是 src/logging 的同一份）：测日志面板时往里写、读出来。 */
  log: LogStore
  /** 改面板设置（跟面板自己发的 set 动作一样生效）：测「改了设置立刻生效」用。 */
  settings(patch: Settings, id?: string): void
  /** 改某张台上面板的品种（跟「继续」换回别的图的品种走同一个入口）。 */
  symbol(symbol: string, id: string): void
  /** 工作区里存着的某个面板现在的品种与设置（读）。 */
  widget(id: string): { symbol: string | null; settings: Record<string, unknown> } | null
  /** 台账（测试台里是内存的）：测交易表时往里写固定的账户与成交，走跟界面同一个动作入口；origin 默认 ui，Agent 的补录传 agent。 */
  ledgerAction(action: LedgerAction, origin?: 'ui' | 'agent'): Promise<LedgerOutcome>
  /** 台账里某一类记录现在的样子（读）。 */
  ledgerQuery(request: LedgerQuery): Promise<unknown[]>
  /** 回放交易结果弹窗里点「在交易日志里打开」的账户（应用里这一步由控制器的 openInJournal 做，测试台只记下）。 */
  openedJournal: string[]
  /** 面板里点「去某某面板」链接时请求打开的面板种类（应用里由控制器的 showPanel 做，测试台只记下）。 */
  shownPanels: string[]
  /** 「问 Agent」交给宿主的摘要文字（应用里由控制器的 askAgent 打开对话面板、放进输入框，测试台只记下；null 是只打开对话面板）。 */
  askedAgent: (string | null)[]
  /** 对话里点「放到工作区」请求开的面板（应用里由控制器的 placePanel 做，测试台只记下）。 */
  placedPanels: { beside: string; kind: string; settings: Record<string, unknown> }[]
  /** Agent 工作区（测试台里 Agent 改的那一个）里现在有的面板种类。 */
  agentWorkspace(): string[]
  /** 登记一个自带助手（builtin:<名字>）并设它的权限档（界面上在连接 › Agent 权限）。 */
  agentGrant(agent: string, levels: Partial<Record<Resource, Level>>): void
  /** Agent 的待确认队列（Agent 的写进「先问」档就排在这里，人接受才执行）：谁提的、哪个操作、现在的状态。 */
  agentProposals(): { agent: string; op: string; state: string }[]
  /** 执行客户端（人的入口，命令都发给服务）：开回放账户、接受待确认订单、开关交易锁、下单，都返回 Promise。Agent 走 window.katana.execution。 */
  execution: ExecutionClient
  /** 主题与减少透明度（界面上在设置 › 外观里）：跟应用里 followAppearance 一样套到根节点，订阅了主题变化的面板重读颜色。 */
  setAppearance(patch: Partial<Appearance>): void
  /** 确认门槛（界面上在图表设置 › 交易里）：空串不确认。 */
  setConfirmAbove: (value: string) => void
  /** 套一套扩展配色（浅色），交回热力图读到的底色、网格色和桌面外壳收到的消息：颜色换算要真画布，只能在浏览器里量（#2734）。 */
  probePalette(
    tokens: Record<string, string>,
    mode?: 'light' | 'dark',
  ): { background: string; grid: string; axis: string; muted: string; sent: unknown }
  /** 开发用：让画图 Worker 抛一个没人接的错（打开时要 paintWorker: true）。 */
  crashPaintWorker(message: string): void
  /** 左上角挂一张带持仓条的图，主题的标签底与字色都给成 label。 */
  mountHoldingStrip(label: string): void
  /** 热力图十字线两块标签里画出的字的像素数；quotes 是盘口标签（档），画在十字线下面。 */
  probeLabelInk(
    tokens: Record<string, string>,
    mode: 'light' | 'dark',
    quotes?: { bid: number; ask: number } | null,
  ): { price: number; time: number; pixels: string }
  /** 全局显示时区（界面上在菜单 › 设置 › 时区）：测「改了时区所有面板的时间一起变」用。 */
  setDisplayZone: (zone: string) => void
  /** 界面语言（界面上在设置 › 外观里）：测「切语言后图上的文字当场变」用；应用里是 followLanguage 做的。 */
  setLanguage: (locale: 'zh-CN' | 'en') => Promise<void>
  /** 模拟市场在 [start, end] 里的逐笔成交（固定时间的纯函数）：测试据此挑限价、核对成交。 */
  simTrades(symbol: string, start: number, end: number): Promise<{ time: number; price: number; amount: number }[]>
  /** 行情回放（全部图表，不经图表上的控制条）：从 start 起、每秒 speed 步、每步 1 秒放；start 是 null 时停。owner 是发起回放的面板 id（默认台上的面板）；scope 默认 all，给 single 就是单图回放。返回现在的回放。 */
  replay(start: number | null, speed?: number, owner?: string, scope?: 'single' | 'all'): Replay | null
  /** 工作区里存着的回放会话（退出回放时存下的）；没有是 null。 */
  savedReplay(): ReplaySave | null
  /** 偏好里存着的回放模板。 */
  replayTemplates(): ReplayTemplate[]
  /** 我的脚本（个人偏好里存的指标脚本）。 */
  scripts(): SavedScript[]
  /** 往我的脚本里存一份。 */
  saveScript(name: string, script: string): Promise<unknown>
  screens(): Screen[]
  watchlists(): Watchlist[]
  /** 改弹出提示用的告警设置（toasts=on）。 */
  toastPrefs(patch: Partial<AlertPrefs>): void
  /** 在 symbol 上建一条告警并记一次触发，弹一条提示（toasts=on）。 */
  fireAlert(symbol: string, price: number): Promise<void>
}

const harness: PanelHarness = {
  actions,
  dialogs,
  clones,
  chart: (id = 'harness') => liveCharts.get(id),
  ledger,
  setSync: (patch) => syncStore.setState((state) => ({ ...state, ...patch })),
  panelSymbol: (symbol, id = 'harness') => appliers.get(id)?.({ type: 'symbol', symbol }),
  setConnection: (id, on) => {
    setPrefs({
      connections: withSourceOn(store.state.prefs.connections, id, on, () =>
        newConnection({ id: id.slice('service:'.length), provider: id.slice('service:'.length) }),
      ),
    })
  },
  publishAccountNames: async (accountConnections) => {
    const endpoint = await discover()
    if (!endpoint) throw new Error('测试没给本机服务的地址（katanaDiscover）')
    const result = await createConnectionVault(endpoint).list()
    if (!result.ok) throw new Error(result.message)
    setAccountNames(buildAccountNames(accountConnections, result.rows))
  },
  symbolFavorites: () => store.state.prefs.symbolFavorites,
  alerts: () => alertService.book,
  alert: (action) => host.alertAction(action),
  targets: () => store.state.prefs.targets,
  target: (action) => host.targetAction(action),
  layers: () =>
    // 台上自己的工作区（回放要用）不算「别的面板」。
    Object.fromEntries(
      store.state.workspace.workspaces
        .filter((item) => item.id !== ownWorkspace.id)
        .flatMap((item) => item.layout.panes[0].widgets)
        .map((widget) => [widget.id, widget.config.layers]),
    ),
  log,
  settings: (patch, id = 'harness') => {
    if (id === 'harness') patchSettings?.(patch)
    else
      for (const [key, value] of Object.entries(patch))
        host.panelAction(id, { type: 'set', key, value: value as never })
  },
  symbol: (symbol, id) => {
    host.panelAction(id, { type: 'symbol', symbol })
  },
  widget: (id) => {
    const found = store.state.workspace.workspaces
      .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
      .find((item) => item.id === id)
    return found ? { symbol: found.symbol, settings: found.config.settings } : null
  },
  ledgerAction: async (action, origin = 'ui') => {
    await ledger.ready
    // Agent 的补录不经界面的入口（host.ledgerAction 只有 ui / import）：这里扮演 Agent，直接走台账的动作入口。
    return origin === 'agent' ? ledgerOutcome(ledger.action(action, 'agent')) : host.ledgerAction(action, origin)
  },
  ledgerQuery: async (request) => {
    await ledger.ready
    return ledger.query(request)
  },
  openedJournal,
  shownPanels,
  askedAgent,
  placedPanels,
  execution,
  setAppearance(patch) {
    const appearance = decodeAppearance({ ...store.state.prefs.appearance, ...patch })
    setPrefs({ appearance })
    applyAppearance(document.documentElement, appearance, false)
  },
  /** 确认门槛（界面上在图表设置 › 交易里）：空串不确认。 */
  setConfirmAbove: (value: string) => host.setConfirmAbove(value),
  probePalette(tokens, mode = 'light') {
    let sent: unknown = null
    window.katanaDesktop = {
      service: () => Promise.resolve(null),
      onServiceChanged: () => () => {},
      setAppearance: (value) => void (sent = value),
    }
    setPackPalettes([{ key: 'probe', name: 'probe', pack: 'probe', mode, tokens }])
    applyAppearance(document.documentElement, { ...DEFAULT_APPEARANCE, palette: 'probe' }, false)
    const colors = readColors(document.body)
    const stops = [
      [0, '#d7263d'],
      [0.5, '#f5f5f5'],
      [1, '#1b7f3b'],
    ] as const
    return {
      background: heatBackground(colors, stops),
      grid: colors.plot.grid,
      axis: colors.axis,
      muted: colors.muted,
      sent,
    }
  },
  probeLabelInk(tokens, mode, quotes = null) {
    setPackPalettes([{ key: 'probe', name: 'probe', pack: 'probe', mode, tokens }])
    applyAppearance(document.documentElement, { ...DEFAULT_APPEARANCE, palette: 'probe' }, false)
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 240
    const g = canvas.getContext('2d', { willReadFrequently: true })!
    // 价格标签在右边轴上、时间标签在下面轴上；十字线落在 (150, 100)。
    drawOverlay(g, {
      width: 400,
      height: 240,
      plotWidth: 320,
      plotHeight: 220,
      window: { left: 0, right: 3_600_000, bottom: 0, top: 220 },
      levelPrice: 1,
      decimals: 2,
      colors: readColors(document.body),
      font: '11px monospace',
      ratio: 1,
      now: null,
      labels: quotes,
      depth: null,
      volume: null,
      volumeMode: 'split',
      volumeByDelta: false,
      lastPrice: null,
      cvd: null,
      crosshair: { x: 150, y: 100 },
    })
    // 跟标签底色差得明显的像素数：字画出来了才有。
    const inked = (x: number, y: number, w: number, h: number) => {
      const { data } = g.getImageData(x, y, w, h)
      let count = 0
      for (let i = 0; i < data.length; i += 4)
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(data[i + c]! - data[c]!))) > 60) count += 1
      return count
    }
    return {
      price: inked(322, 94, 70, 12),
      time: inked(132, 223, 36, 14),
      // 价格标签那一块的像素：有没有盘口压在下面，都该一模一样。
      pixels: Array.from(g.getImageData(322, 94, 70, 12).data).join(),
    }
  },
  mountHoldingStrip(label) {
    const element = document.createElement('div')
    element.id = 'holding-probe'
    element.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:320px;z-index:2147483647'
    document.body.append(element)
    const api = createChart(element, {
      intervalMs: null,
      maxima: 'off',
      colors: { crosshairLabel: label, crosshairLabelText: label },
    })
    const bars = Array.from({ length: 40 }, (_, i) => ({
      time: i * 60_000,
      open: 10,
      high: 11,
      low: 9,
      close: 10,
      volume: 1,
    }))
    api.mainSeries().setData(bars)
    const trade = { side: 'long' as const, quantity: 1, pnl: 2, open: false, entryPrice: 10, exitPrice: 11 }
    drawHoldingStrip(
      api,
      [{ ...trade, entryTime: bars[10]!.time, exitTime: bars[30]!.time, entryBar: 10, exitBar: 30 }],
      null,
      () => {},
    )
  },
  // 开发用（#748）：让画图 Worker 抛一个没人接的错（paintWorker: true 时才有 Worker）。
  crashPaintWorker: (message: string) => paintWorker?.postMessage({ type: 'crash', message }),
  setDisplayZone: (zone: string) => host.setDisplayZone(zone),
  setLanguage: (locale) => activateLocale(locale),
  simTrades: (symbol, start, end) =>
    createSimFeed({ now: () => end, every: () => () => {} }).getTrades!({
      symbol,
      start,
      end,
      limit: 1_000_000,
      signal: new AbortController().signal,
    }),
  replay(start, speed = 1, owner = 'harness', scope = 'all') {
    setReplay(
      start === null
        ? null
        : startReplay({ session: nextSession(), scope, owner, start, step: 1000, speed, playing: true }, Date.now()),
    )
    return currentReplay()
  },
  savedReplay: () => store.state.workspace.workspaces.find((item) => item.id === 'harness')?.replay ?? null,
  replayTemplates: () => store.state.prefs.replayTemplates,
  scripts: () => store.state.prefs.scripts,
  saveScript: (name, script) => host.scriptLibraryAction({ type: 'create', name, script, language: 'pine' }),
  screens: () => store.state.prefs.screens,
  watchlists: () => store.state.prefs.watchlists,
  toastPrefs: (patch) => agentController.setAlertPrefs(patch),
  agentWorkspace: () =>
    agentController.store.state.workspace.workspaces.flatMap((item) =>
      item.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.kind)),
    ),
  agentProposals: () =>
    agentController.proposals.store.state.items.map(({ agent, op, state }) => ({ agent, op, state })),
  agentGrant(agent, levels) {
    const key = `builtin:${agent}`
    agentController.registerAgent({ kind: 'builtin', name: agent })
    agentController.setAgentGrant(key, { levels })
  },
  async fireAlert(symbol, price) {
    await agentController.alertAction({ type: 'create', symbol, condition: 'above', price })
    alertService.trade(symbol, price - 1)
    alertService.trade(symbol, price + 1)
    await alertMirror.refresh()
  },
  async settle() {
    await document.fonts.ready
    paintHost.invalidateAll()
    await frame()
    await frame()
    for (let waited = 0; waited < SETTLE_DRAW_FRAMES && !drawn(); waited++) await frame()
  },
}
Object.assign(window, { panelHarness: harness })
if (serviceMonitor)
  Object.assign(window, {
    serviceHarness: {
      monitor: serviceMonitor,
      link: serviceLink,
      workerErrors,
      ready: () =>
        serviceLink.state().status === 'up' &&
        serviceSources.list().length > 0 &&
        knownInstrument('SIM1USDT-PERP.SIM') !== undefined,
    },
  })

export type ServiceHarness = {
  monitor: LocalServiceMonitor
  link: typeof serviceLink
  workerErrors: string[]
  /** 链路连上、服务的数据源清单和品种目录也到了（面板能开始取数，回放账户认得品种）。 */
  ready(): boolean
}
