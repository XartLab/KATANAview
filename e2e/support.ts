// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import type { ConnectedAgent } from '../src/agent/bridge'
import type { PanelHarness, ServiceHarness } from './harness/panel'
import { laneClient, type Lane, type LaneClient } from './lanes'
import { SERVICE_URL } from './local-service-support'

declare global {
  interface Window {
    panelHarness: PanelHarness
    /** 接行情时（默认，connect 不是 off）才有：找服务的监视器和这个页面线程里的行情链路。 */
    serviceHarness?: ServiceHarness
    /** 测试里扮演 Agent 的句柄（每项资源开到最宽），测试台建的。 */
    agent?: ConnectedAgent
  }
}

/** 固定时刻：2026-10-08 03:00 UTC，当天开盘后三小时。模拟行情是时间的纯函数，同一时刻每次都一样。 */
export const FIXED_TIME = Date.UTC(2026, 9, 8, 3)

export const SIM1 = 'SIM1USDT-PERP.SIM'
/** 图表设置：图上的策略只回测这一段（kit/order/backtest-setup.ts），断言好按固定的行情算。 */
export const backtestSpan = (symbol: string, timeframe: string, from: number, to: number) => ({
  backtest: JSON.stringify({ spans: { [`${symbol}|${timeframe}`]: { from, to } } }),
})

/** 模拟现货（没有保证金）。 */
export const SIM3 = 'SIM3USDT.SIM'

// 行情经本机服务（#324）：整个 e2e 共用一个服务进程（playwright.config.ts 的第二个 webServer），每个页面一条车道——
// 自己的 token、手动拨的时钟，并行的用例互不干扰。服务的地址和车道的 token 经页面里的 window.katanaDiscover 交给前端的找服务，
// 健康检查、换票据、WebSocket 都是真的。
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const laneOf = new WeakMap<Page, Lane>()

/** 把车道交给这个页面：页面里的找服务指向它，页面一关就清理。 */
async function attachLane(page: Page, lane: Lane) {
  laneOf.set(page, lane)
  page.once('close', () => {
    void lanes.remove(lane).catch(() => {})
  })
  await page.addInitScript((endpoint) => {
    Object.assign(window, { katanaDiscover: () => Promise.resolve(endpoint) })
  }, lane.endpoint)
  return lane
}

/** 给这个页面建一条车道（时间在 now），页面一关就清理。 */
async function openLane(page: Page, now: number): Promise<Lane> {
  return attachLane(page, await lanes.create(now))
}

/**
 * 拨时间：服务这条车道的时钟和浏览器的 Date.now() 一起拨到 time（前端的告警时间、回放的墙钟对齐读的是浏览器的）。
 * 服务那头先拨，返回时该推的数据已经在路上。没有车道的页面（connect=false）只拨浏览器的。
 */
export async function setTime(page: Page, time: number) {
  const lane = laneOf.get(page)
  if (lane) await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}

/** 往这个页面那条车道的本地仓库预置一个日线序列并留一段缺口（数据状态面板的用例，#2377）。 */
export async function seedDataStatus(page: Page, fixture: Parameters<LaneClient['seedDataStatus']>[1]) {
  const lane = laneOf.get(page)
  if (!lane) throw new Error('这个页面还没有车道：先 openPanel')
  await lanes.seedDataStatus(lane, fixture)
}

/** 往这个页面那条车道的限频夹具里压一串请求（「限速排队」的用例，#3002）。 */
export async function pushRateLimit(page: Page, fixture: Parameters<LaneClient['pushRateLimit']>[1]) {
  const lane = laneOf.get(page)
  if (!lane) throw new Error('这个页面还没有车道：先 openPanel')
  await lanes.pushRateLimit(lane, fixture)
}

/** 往这个页面那条车道的本地仓库写一段模拟 A 股、改坏几天（数据体检的用例，#2787）。 */
export async function seedDataHealth(page: Page, fixture: Parameters<LaneClient['seedDataHealth']>[1]) {
  const lane = laneOf.get(page)
  if (!lane) throw new Error('这个页面还没有车道：先 openPanel')
  await lanes.seedDataHealth(lane, fixture)
}

type Open = {
  kind: string
  symbol?: string | null
  settings?: Record<string, unknown>
  columns?: { id: string; visible: boolean; width: number }[]
  layers?: {
    id: string
    ref: string
    hidden: boolean
    collapsed?: boolean
    params?: Record<string, unknown>
    script?: string
  }[]
  connect?: boolean
  /** 服务连着、数据源一个都没连（默认连着 service:sim）；首屏「一键连接」的样子。 */
  linked?: boolean
  width?: number
  height?: number
  /** 在主体上面画面板的工具条（默认不画）。 */
  toolbar?: boolean
  /** 面板请求打开品种搜索时真的挂出品种搜索对话框（默认只记下请求）。 */
  search?: boolean
  /** 面板请求打开设置时真的在面板右边停靠出设置栏（默认什么也不做）。 */
  settingsDock?: boolean
  /** 挂上外壳的告警弹出提示（默认不挂）。 */
  toasts?: boolean
  /** 挂上「试穿」条与「待确认」入口（Agent 改动的人这头，#1915 第三刀）。 */
  agentUi?: boolean
  time?: number
  group?: string
  watchlists?: unknown
  alerts?: unknown
  /** 宿主看得到的别的工作区与面板（告警面板汇总磁带提醒用）。 */
  workspaces?: { id: string; name: string; widgets: unknown[] }[]
  /** 第二个面板（面板 id harness2，画在 #pane2，联动组内同步用）：没给的跟第一个一样（设置是在第一个上叠加）。 */
  peer?: { kind?: string; symbol?: string | null; settings?: Record<string, unknown>; group?: string | null }
  /** 画家跑在真的画图 Worker 里（默认跑在页面里，时间由 page.clock 管）。 */
  paintWorker?: boolean
  /** 台账存进真的 IndexedDB（默认只放内存）：测刷新后记录还在。 */
  persistLedger?: boolean
  /** A 股看板的稿件存进真的 IndexedDB（默认只放内存）：测接受后刷新还在。 */
  persistBriefs?: boolean
  /** 全局显示时区（默认 UTC，固定住，不靠机器或浏览器的时区）：'Asia/Shanghai'、'local'、'utc'……运行中用 panelHarness.setDisplayZone 改。 */
  displayZone?: string
  /** 联动组内的同步开关（工作区级）：初始值，运行中用 window.panelHarness.setSync 改。 */
  sync?: { interval?: boolean; sector?: boolean; tradeDate?: boolean; crosshair?: boolean; time?: boolean }
}

/** 固定时间（默认 FIXED_TIME）后打开测试台，挂一个面板。 */
export async function openPanel(
  page: Page,
  {
    kind,
    symbol = SIM1,
    settings = {},
    columns,
    layers,
    connect = true,
    linked = true,
    width,
    height,
    toolbar,
    search,
    settingsDock,
    toasts,
    agentUi,
    time = FIXED_TIME,
    group,
    watchlists,
    alerts,
    workspaces,
    peer,
    sync,
    displayZone,
    persistLedger,
    persistBriefs,
    paintWorker,
  }: Open,
) {
  if (connect && !laneOf.has(page)) await openLane(page, time)
  await page.clock.setFixedTime(time)
  const params = new URLSearchParams({ kind, settings: JSON.stringify(settings) })
  if (symbol) params.set('symbol', symbol)
  if (columns) params.set('columns', JSON.stringify(columns))
  if (layers) params.set('layers', JSON.stringify(layers))
  if (!connect) params.set('connect', 'off')
  if (!linked) params.set('linked', 'off')
  if (width) params.set('width', String(width))
  if (height) params.set('height', String(height))
  if (toolbar) params.set('toolbar', 'on')
  if (search) params.set('search', 'on')
  if (settingsDock) params.set('settingsDock', 'on')
  if (toasts) params.set('toasts', 'on')
  if (agentUi) params.set('agentUi', 'on')
  if (group) params.set('group', group)
  if (peer) params.set('peer', JSON.stringify(peer))
  if (sync) params.set('sync', JSON.stringify(sync))
  if (displayZone) params.set('displayZone', displayZone)
  if (persistLedger) params.set('ledger', 'idb')
  if (persistBriefs) params.set('briefs', 'idb')
  if (paintWorker) params.set('paint', 'worker')
  // 列表可能很长（250 个品种），不放进地址：页面加载前放到 window 上。
  if (watchlists)
    await page.addInitScript((lists) => {
      Object.assign(window, { harnessWatchlists: lists })
    }, watchlists)
  if (alerts)
    await page.addInitScript((book) => {
      Object.assign(window, { harnessAlerts: book })
    }, alerts)
  if (workspaces)
    await page.addInitScript((list) => {
      Object.assign(window, { harnessWorkspaces: list })
    }, workspaces)
  await page.goto(`/panel.html?${params}`)
  await page.waitForFunction(() => window.panelHarness !== undefined)
  // 链路连上、数据源清单和品种目录到了再还给测试：面板这时才取得到数据、回放账户才认得品种（经服务要几十毫秒）。
  if (connect) await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
}

/** 设置栏里切到某个页签（左边竖排页签栏，#1832；放不下时栏自己滚，点击会滚到可见）。 */
export async function openSettingsTab(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click()
}
