// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page } from '@playwright/test'
import type { ConnectedAgent } from '../src/agent/bridge'
import type { PanelHarness, ServiceHarness } from './harness/panel'
import { laneClient, type Lane } from './lanes'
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

/** 截图用的固定时刻：2026-10-08 03:00 UTC，当天开盘后三小时。模拟行情是时间的纯函数，同一时刻每次都一样。 */
export const FIXED_TIME = Date.UTC(2026, 9, 8, 3)

export const SIM1 = 'SIM1USDT.P@sim'

// 行情经本机服务（#324）：整个 e2e 共用一个服务进程（playwright.config.ts 的第二个 webServer），每个页面一条车道——
// 自己的 token、手动拨的时钟，并行的用例互不干扰。服务的地址和车道的 token 经页面里的 window.katanaDiscover 交给前端的找服务，
// 健康检查、换票据、WebSocket 都是真的。
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const laneOf = new WeakMap<Page, Lane>()

const keptLanes = new WeakSet<Page>()

/** 把车道交给这个页面：页面里的找服务指向它，页面一关就清理（keepLane 过的除外）。 */
async function attachLane(page: Page, lane: Lane) {
  laneOf.set(page, lane)
  page.once('close', () => {
    if (!keptLanes.has(page)) void lanes.remove(lane).catch(() => {})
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

/** 这个页面的车道（要自己开原始连接时用）。 */
export function laneOfPage(page: Page): Lane {
  const lane = laneOf.get(page)
  if (!lane) throw new Error('这个页面没有车道')
  return lane
}

/** 页面关掉时不清理车道（服务里的锁、账户、待确认都留着）；用完要 dropLane。测「浏览器不开」。 */
export function keepLane(page: Page): Lane {
  keptLanes.add(page)
  return laneOfPage(page)
}

/** 清理 keepLane 留下的车道。 */
export async function dropLane(lane: Lane) {
  await lanes.remove(lane).catch(() => {})
}

/** 让一个新页面接着用已有的车道（之后 openPanel 不再另建）。 */
export async function adoptLane(page: Page, lane: Lane) {
  await attachLane(page, lane)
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

/** 让这个页面的车道上的模拟数据集取不到（例：{ code: 'format_changed', text: '…' }），null 恢复；之后下一次重取就失败 / 恢复。 */
export async function setDatasetFault(page: Page, reason: { code: string; text: string } | null) {
  const lane = laneOf.get(page)
  if (!lane) throw new Error('这个页面没有车道（connect=false）')
  await lanes.setDatasetFault(lane, reason)
}

/** 把这个页面的车道里服务的风控存储写成这段文本（服务那头的库坏了；下一次评估读到就是「读不出来」）。 */
export async function corruptRiskStorage(page: Page, text: string) {
  const lane = laneOf.get(page)
  if (!lane) throw new Error('这个页面没有车道')
  await lanes.corruptRiskStorage(lane, text)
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
  /** 全局显示时区（默认 UTC，固定住，不靠机器或浏览器的时区）：'Asia/Shanghai'、'local'、'utc'……运行中用 panelHarness.setDisplayZone 改。 */
  displayZone?: string
  /** 联动组内的同步开关（工作区级）：初始值，运行中用 window.panelHarness.setSync 改。 */
  sync?: { interval?: boolean; crosshair?: boolean; time?: boolean }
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
    time = FIXED_TIME,
    group,
    watchlists,
    alerts,
    workspaces,
    peer,
    sync,
    displayZone,
    persistLedger,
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
  if (group) params.set('group', group)
  if (peer) params.set('peer', JSON.stringify(peer))
  if (sync) params.set('sync', JSON.stringify(sync))
  if (displayZone) params.set('displayZone', displayZone)
  if (persistLedger) params.set('ledger', 'idb')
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

/** 截面板：先等字体到齐、重画一遍。 */
export async function expectPanel(page: Page, name: string) {
  await page.evaluate(() => window.panelHarness.settle())
  await expect(page.locator('#pane')).toHaveScreenshot(name)
}

/**
 * 设置栏里切到某个页签。页签条放不下的页签收在「全部页签」菜单里（SettingsDock），看得见就直接点，看不见就从菜单里选。
 */
export async function openSettingsTab(page: Page, name: string) {
  const tab = page.getByRole('tab', { name, exact: true })
  if (await tab.count()) {
    await tab.click()
    return
  }
  await page.getByRole('button', { name: '全部页签' }).click()
  await page
    .getByRole('menu', { name: '全部页签' })
    .locator('[role^="menuitem"]')
    .filter({ hasText: new RegExp(`^\\s*(✓\\s*)?${name}\\s*$`) })
    .click()
}
