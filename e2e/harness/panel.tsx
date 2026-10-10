import { createStore } from '@tanstack/react-store'
import type { ChartApi } from '@katanaview/chart'
import { GpuStage } from '@katanaview/chart/gpu'
import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { currentReplay, nextSession, setReplay, startReplay, type Replay } from '../../src/connections/replay'
import { sourceById } from '../../src/connections/sources'
import { decodeAgentPref } from '../../src/connections/agents'
import type { PanelKind } from '../../src/panels/catalog'
import { resolveSettings, updateLayer } from '../../src/panels/kit/config'
import { PanelHostContext, type PanelHost } from '../../src/panels/kit/host'
import { createFlowClient, FlowContext, type FlowPort } from '../../src/panels/kit/flow-client'
import { createFlowHost } from '../../src/panels/kit/flow-host'
import type { FromFlow } from '../../src/panels/kit/flow-protocol'
import { createPaintClient, PaintContext, type PaintPort } from '../../src/panels/kit/paint-client'
import { createPaintHost } from '../../src/panels/kit/paint-host'
import type { FromPaint } from '../../src/panels/kit/paint-protocol'
import { PaintScheduler } from '../../src/panels/kit/paint-scheduler'
import type {
  ActionResult,
  ColumnState,
  Layer,
  PanelAction,
  PanelContext,
  PanelInstance,
  Settings,
  ShellDialog,
} from '../../src/panels/kit/types'
import { DEFAULT_SOUND } from '../../src/panels/kit/alert-sound'
import { applyAlertAction, decodeAlerts, type AlertAction, type AlertBook } from '../../src/panels/kit/alerts'
import { liveCharts } from '../../src/panels/chart/LiveChart'
import { applyWatchlistAction, decodeWatchlists } from '../../src/panels/kit/watchlists'
import type { LinkGroup } from '../../src/ui/Led'
import { specFor } from '../../src/panels/registry'
import { PAINTERS } from '../../src/painters'
import { PanelBoundary } from '../../src/workspace/PanelBoundary'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/chat.css'

// 面板的截图测试台：照应用一样挂一个面板的主体（列头、空态这些 DOM 都在），画家跟 Worker 里的是同一张表（src/painters.ts）、
// 同一个宿主与调度器，只是跑在页面这个线程里：Playwright 的 page.clock 管得到这里的时间，模拟行情才是固定的。
// 地址参数：kind 面板种类；symbol 品种；settings 设置的覆盖项（JSON）；columns 列状态、layers 图层（JSON，不给用默认）；
// connect=off 不接模拟行情（看空态）；width、height 面板大小；group 联动组。
// 市场回放跟应用一样是这个线程里的模块状态（connections/replay.ts）；画家也跑在页面里，不用另外发给 Worker。
// 自选列表、价格告警从 window.harnessWatchlists、window.harnessAlerts 读（openPanel 在页面加载前放上去），不给用默认的；
// 宿主看得到的别的工作区与面板（告警面板汇总磁带提醒用）从 window.harnessWorkspaces 读，不给就是空的。
// 主体照应用一样包在错误边界里；window.harnessCrash 为真时主体渲染时抛错（测错误边界）。

const params = new URLSearchParams(location.search)
const kind = (params.get('kind') ?? 'smartTape') as PanelKind
const symbol = params.get('symbol')
const settings = JSON.parse(params.get('settings') ?? '{}') as Settings
const columns = JSON.parse(params.get('columns') ?? '[]') as ColumnState[]
const layers = JSON.parse(params.get('layers') ?? '[]') as Layer[]
const connections = params.get('connect') === 'off' ? [] : ['sim']
const group = (params.get('group') ?? null) as LinkGroup | null
const width = Number(params.get('width') ?? 480)
const height = Number(params.get('height') ?? 320)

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
const port: PaintPort = {
  postMessage: (message) => paintHost.handle(message),
  addEventListener: (_type, listener) => {
    listeners.push(listener)
  },
}
// 订单流 Worker 的宿主也跑在页面里（时间同样由 page.clock 管）；回报照样排到微任务。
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
  env: { clock: () => performance.now(), pause: () => new Promise((resolve) => setTimeout(resolve, 0)) },
})
const flowPort: FlowPort = {
  postMessage: (message) => flowHost.handle(message),
  addEventListener: (_type, listener) => {
    flowListeners.push(listener)
  },
}

const spec = specFor(kind)
type HarnessWorkspace = { id: string; name: string; widgets: PanelInstance[] }
const workspaces = ((window as { harnessWorkspaces?: HarnessWorkspace[] }).harnessWorkspaces ?? []).map(
  ({ id, name, widgets }) => ({ id, name, layout: { panes: [{ widgets }] } }),
)
// 自选列表、告警、别的面板的图层照应用一样走同一个纯函数，改了就更新这份（不存）。
const store = createStore({
  prefs: {
    indicatorFavorites: [] as string[],
    indicatorRecents: [] as string[],
    connections,
    agent: decodeAgentPref((window as { harnessAgent?: unknown }).harnessAgent),
    watchlists: decodeWatchlists((window as { harnessWatchlists?: unknown }).harnessWatchlists),
    alerts: decodeAlerts((window as { harnessAlerts?: unknown }).harnessAlerts),
    sound: DEFAULT_SOUND,
  },
  workspace: { workspaces },
})
const host: PanelHost = {
  store,
  toggleIndicatorFavorite: () => {},
  watchlistAction: (action) => {
    const { lists, result } = applyWatchlistAction(
      store.state.prefs.watchlists,
      action,
      () => `w-${Math.random().toString(36).slice(2, 10)}`,
    )
    store.setState((state) => ({ ...state, prefs: { ...state.prefs, watchlists: lists } }))
    return result
  },
  alertAction: (action) => {
    const { book, result } = applyAlertAction(
      store.state.prefs.alerts,
      action,
      Date.now(),
      () => `a-${Math.random().toString(36).slice(2, 10)}`,
    )
    store.setState((state) => ({ ...state, prefs: { ...state.prefs, alerts: book } }))
    return result
  },
  // 测试台只认图层的开关与删除（告警面板只发这个）。
  panelAction: (widgetId, action) => {
    if (action.type !== 'layer') return { ok: false, message: '测试台只认图层' }
    const widget = store.state.workspace.workspaces
      .flatMap((item) => item.layout.panes[0].widgets)
      .find((item) => item.id === widgetId)
    if (!widget) return { ok: false, message: '面板不存在' }
    const config = updateLayer(widget.config, action.id, action)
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
    return { ok: true }
  },
}
/** 面板发出的修改与对话框请求，按顺序记下来给测试读；换品种、改设置、改图层照应用一样生效。 */
const actions: PanelAction[] = []
const dialogs: ShellDialog[] = []
/** 测试里改设置的入口（Harness 挂上后才有）。 */
let patchSettings: ((patch: Settings) => void) | null = null

function Harness() {
  const [state, setState] = useState({ symbol, settings, layers })
  const [dialog, setDialog] = useState<string | null>(null)
  useEffect(() => {
    patchSettings = (patch) => setState((current) => ({ ...current, settings: { ...current.settings, ...patch } }))
    return () => {
      patchSettings = null
    }
  }, [])
  const instance: PanelInstance = {
    id: 'harness',
    kind,
    symbol: state.symbol,
    group,
    config: {
      settings: state.settings,
      columns,
      toolbar: { hidden: [], order: [] },
      layers: state.layers,
      template: null,
    },
  }
  const ctx: PanelContext = {
    instance,
    workspaceId: 'harness',
    spec,
    settings: resolveSettings(spec, state.settings),
    market: 'all',
    sync: { interval: false, crosshair: false, time: false, drawings: false },
    dispatch: (action) => {
      actions.push(action)
      if (action.type === 'symbol') setState((current) => ({ ...current, symbol: action.symbol }))
      if (action.type === 'set')
        setState((current) => ({ ...current, settings: { ...current.settings, [action.key]: action.value } }))
      if (action.type === 'layer')
        setState((current) => {
          const config = updateLayer({ ...instance.config, layers: current.layers }, action.id, action)
          return typeof config === 'string' ? current : { ...current, layers: config.layers }
        })
      return { ok: true }
    },
    openSettings: () => {},
    templates: { items: {}, defaultName: null },
    openTemplates: () => {},
    openDialog: (next) => {
      dialogs.push(next)
    },
    openPanelDialog: setDialog,
    clone: null,
  }
  const Body = spec.Body
  const Dialog = dialog ? spec.dialogs?.[dialog] : undefined
  return (
    <>
      <PanelBoundary resetKey={state}>
        <Crash>
          <Body ctx={ctx} />
        </Crash>
      </PanelBoundary>
      {Dialog && <Dialog ctx={ctx} open onClose={() => setDialog(null)} />}
    </>
  )
}

/** 测面板出错用：window.harnessCrash 为真时，面板主体渲染时抛错（错误边界接住，只这个面板显示错误）。 */
function Crash({ children }: { children: ReactNode }) {
  if ((window as { harnessCrash?: boolean }).harnessCrash) throw new Error('测试台让面板抛的错')
  return children
}

createRoot(document.getElementById('root')!).render(
  <PaintContext value={createPaintClient(port)}>
    <FlowContext value={createFlowClient(() => flowPort)}>
      <PanelHostContext value={host}>
        {/* 应用的字体与行高设在 .kc-app 上（base.css），面板里没自己设字体的文字跟着它；测试台也套一层，跟应用里看到的一样。 */}
        <div className="kc-app">
          <div id="pane" className="kc-pane-content" style={{ flex: 'none', width, height }}>
            <Harness />
          </div>
        </div>
      </PanelHostContext>
    </FlowContext>
  </PaintContext>,
)

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

export type PanelHarness = {
  /** 字体到齐后全部重画一遍，再等两帧：截图前调，画布上的字才是 Inter 而不是后备字体。 */
  settle(): Promise<void>
  /** 面板发出的修改（ctx.dispatch）。 */
  actions: PanelAction[]
  /** 面板请求外壳打开的对话框（ctx.openDialog）。 */
  dialogs: ShellDialog[]
  /** 图表面板的引擎（坐标换算用）；不是图表面板是 undefined。 */
  chart(): ChartApi | undefined
  /** 现在的价格告警（面板改过的也在里面）。 */
  alerts(): AlertBook
  /** 改价格告警（跟面板走同一个入口）：测试里在图上现有的价位建告警用。 */
  alert(action: AlertAction): ActionResult
  /** 宿主里别的面板现在的图层（面板改过的也在里面），按面板 id。 */
  layers(): Record<string, Layer[]>
  /** 改面板设置（跟面板自己发的 set 动作一样生效）：测「改了设置立刻生效」用。 */
  settings(patch: Settings): void
  /** 市场回放（跟市场回放面板走同一个入口）：从 start 起、按 speed 放；start 是 null 时停。返回现在的回放。 */
  replay(start: number | null, speed?: number): Replay | null
}

const harness: PanelHarness = {
  actions,
  dialogs,
  chart: () => liveCharts.get('harness'),
  alerts: () => store.state.prefs.alerts,
  alert: (action) => host.alertAction(action),
  layers: () =>
    Object.fromEntries(
      store.state.workspace.workspaces
        .flatMap((item) => item.layout.panes[0].widgets)
        .map((widget) => [widget.id, widget.config.layers]),
    ),
  settings: (patch) => patchSettings?.(patch),
  replay(start, speed = 1) {
    setReplay(start === null ? null : startReplay(nextSession(), start, speed, Date.now()))
    return currentReplay()
  },
  async settle() {
    await document.fonts.ready
    paintHost.invalidateAll()
    await frame()
    await frame()
  },
}
Object.assign(window, { panelHarness: harness })
