import { expect, type Page } from '@playwright/test'
import type { PanelHarness } from './harness/panel'

declare global {
  interface Window {
    panelHarness: PanelHarness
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
  layers?: { id: string; ref: string; hidden: boolean; params?: Record<string, unknown> }[]
  connect?: boolean
  width?: number
  height?: number
  time?: number
  group?: string
  watchlists?: unknown
  alerts?: unknown
  /** 宿主看得到的别的工作区与面板（告警面板汇总磁带提醒用）。 */
  workspaces?: { id: string; name: string; widgets: unknown[] }[]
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
    time = FIXED_TIME,
    group,
    watchlists,
    alerts,
    workspaces,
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
  if (group) params.set('group', group)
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
