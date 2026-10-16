import { expect, type Page } from '@playwright/test'
import type { ConnectedAgent } from '../src/agent/bridge'
import type { PanelHarness, ServiceHarness } from './harness/panel'

declare global {
  interface Window {
    panelHarness: PanelHarness
    /** 行情经本机服务时（connect=service）才有：找服务的监视器和这个页面线程里的行情链路。 */
    serviceHarness?: ServiceHarness
    /** 测试里扮演 Agent 的句柄（每项资源开到最宽），测试台建的。 */
    agent?: ConnectedAgent
  }
}

/** 截图用的固定时刻：2026-10-08 03:00 UTC，当天开盘后三小时。模拟行情是时间的纯函数，同一时刻每次都一样。 */
export const FIXED_TIME = Date.UTC(2026, 9, 8, 3)

export const SIM1 = 'SIM1USDT.P@sim'

type Open = {
  kind: string
  symbol?: string | null
  settings?: Record<string, unknown>
  columns?: { id: string; visible: boolean; width: number }[]
  layers?: { id: string; ref: string; hidden: boolean; collapsed?: boolean; params?: Record<string, unknown> }[]
  connect?: boolean
  width?: number
  height?: number
  /** 在主体上面画面板的工具条（默认不画）。 */
  toolbar?: boolean
  /** 面板请求打开品种搜索时真的挂出品种搜索对话框（默认只记下请求）。 */
  search?: boolean
  /** 面板请求打开设置时真的挂出设置对话框（默认什么也不做）。 */
  settingsDialog?: boolean
  time?: number
  group?: string
  watchlists?: unknown
  alerts?: unknown
  /** 宿主看得到的别的工作区与面板（告警面板汇总磁带提醒用）。 */
  workspaces?: { id: string; name: string; widgets: unknown[] }[]
  /** 第二个面板（面板 id harness2，画在 #pane2，联动组内同步用）：没给的跟第一个一样（设置是在第一个上叠加）。 */
  peer?: { kind?: string; symbol?: string | null; settings?: Record<string, unknown>; group?: string | null }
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
    width,
    height,
    toolbar,
    search,
    settingsDialog,
    time = FIXED_TIME,
    group,
    watchlists,
    alerts,
    workspaces,
    peer,
    sync,
  }: Open,
) {
  await page.clock.setFixedTime(time)
  const params = new URLSearchParams({ kind, settings: JSON.stringify(settings) })
  if (symbol) params.set('symbol', symbol)
  if (columns) params.set('columns', JSON.stringify(columns))
  if (layers) params.set('layers', JSON.stringify(layers))
  if (!connect) params.set('connect', 'off')
  if (width) params.set('width', String(width))
  if (height) params.set('height', String(height))
  if (toolbar) params.set('toolbar', 'on')
  if (search) params.set('search', 'on')
  if (settingsDialog) params.set('settingsDialog', 'on')
  if (group) params.set('group', group)
  if (peer) params.set('peer', JSON.stringify(peer))
  if (sync) params.set('sync', JSON.stringify(sync))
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
}

/** 截面板：先等字体到齐、重画一遍。 */
export async function expectPanel(page: Page, name: string) {
  await page.evaluate(() => window.panelHarness.settle())
  await expect(page.locator('#pane')).toHaveScreenshot(name)
}
