// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { emptyConfig } from '../src/panels/kit/config'
import type { PanelInstance } from '../src/panels/kit/types'
import {
  activeWorkspace,
  addPaneWidget,
  initialWorkspaceState,
  replacePaneWidget,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
} from '../src/workspace/model'
import { enterApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 关闭改过的面板前确认（#750，对齐表第 11 节第 35 行，照 ATAS Closing Modules 的 Don't Ask Again / Today）：走完整界面，没有截图。
// 加了指标的图点格子头的 ✕ 先弹确认框，取消留着，勾「不再询问」关掉；之后再改过的图点 ✕ 直接关。原样的面板一直直接关。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const chartWidget = (id: string, layers: PanelInstance['config']['layers'] = []): PanelInstance => ({
  id,
  kind: 'chart',
  symbol: null,
  group: null,
  config: { ...emptyConfig(), layers },
})

/**
 * 默认首屏（图表、自选、品种详情、市场深度与仓位订单账户的页签），自选那格换成第二张图（两张都没有行情，指标库照样能加）。
 * 窗格序号：1 原来的图、2 第二张图、3 品种详情、4 页签那格。存档只在还没有时放。
 */
async function seed(page: Page, second: PanelInstance) {
  const state = initialWorkspaceState()
  const workspace = activeWorkspace(state)
  const raw = serializeWorkspaceState(replacePaneWidget(state, workspace.id, 'p2', second))
  await page.addInitScript(
    ([key, value]) => {
      if (location.protocol === 'http:' && localStorage.getItem(key) === null) localStorage.setItem(key, value)
    },
    [WORKSPACE_STORAGE_KEY, raw] as const,
  )
  await page.goto('/')
  // 根路径先是开屏页（#1350），点「进入工作台」才到工作区；这几条用例在 #1350 之后一直过不去（origin/main 上同样失败）。
  await enterApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
}

const pane = (page: Page, position: number) => page.getByRole('region', { name: new RegExp(`（窗格 ${position}）$`) })
const charts = (page: Page) => page.locator('.kc-pane .kc-chart-plot')

/** 从图表顶栏的「指标」加一个 RSI。 */
async function addRsi(section: Locator) {
  const page = section.page()
  await section.getByRole('button', { name: '指标', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索指标' }).fill('RSI')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '指标' })).toBeHidden()
}

test('加了指标的图点 ✕ 先问：取消留着，勾不再询问后关掉，之后改过的图点 ✕ 直接关', async ({ page }) => {
  await seed(page, chartWidget('second-chart'))
  await expect(charts(page)).toHaveCount(2)

  // 原样的面板（页签那格里当前的市场深度）直接关，不问
  await expect(pane(page, 4).getByRole('tab')).toHaveCount(4)
  await pane(page, 4).getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(pane(page, 4).getByRole('tab')).toHaveCount(3)

  // 第二张图独占一格：关掉它整格关掉
  const lone = pane(page, 2)
  await addRsi(lone)
  await lone.getByRole('button', { name: '关闭', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '关闭面板' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('这个面板改过设置、加了指标或画了图')

  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  await expect(charts(page)).toHaveCount(2)

  await lone.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('checkbox', { name: '不再询问' }).click()
  await expect(dialog.getByRole('combobox', { name: '不再询问的期限' })).toHaveText(/以后都不问/)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(charts(page)).toHaveCount(1)

  // 剩下那张图也改过，点 ✕ 不再问，直接关掉它
  const second = page.locator('.kc-pane', { has: page.locator('.kc-chart-plot') })
  await addRsi(second)
  await second.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(charts(page)).toHaveCount(0)

  // 设置 › 通用 里能重新打开
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await page
    .getByRole('dialog', { name: '设置' })
    .getByRole('navigation', { name: '设置页' })
    .getByRole('button', { name: '通用' })
    .click()
  const toggle = page.getByRole('switch', { name: '关闭面板前确认' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
})

/** 格子头右键（右键点在最大化按钮上，头部中间是工具条，有它自己的菜单）「替换面板」，搜一项点它。 */
async function replaceWith(section: Locator, name: string) {
  const page = section.page()
  await section.getByRole('button', { name: '最大化' }).click({ button: 'right' })
  await page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '替换面板' }).hover()
  const list = page.getByRole('menu', { name: '替换面板' })
  await expect(list).toBeVisible()
  await page.getByLabel('搜索面板').fill(name)
  await list
    .getByRole('menuitem', { name: new RegExp(`^${name}`) })
    .first()
    .click()
}

test('替换改过的面板也先问（#1323）：取消后图和指标还在，确认后换掉；原样的面板替换不问', async ({ page }) => {
  await seed(page, chartWidget('second-chart'))
  await expect(charts(page)).toHaveCount(2)

  // 原样的面板（品种详情）替换成提醒：不问，直接换
  await replaceWith(pane(page, 3), '提醒')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('region', { name: '提醒（窗格 3）' })).toBeVisible()

  // 第二张图加了 RSI：替换先弹确认框
  const lone = pane(page, 2)
  await addRsi(lone)
  await replaceWith(lone, '提醒')
  const dialog = page.getByRole('dialog', { name: '替换面板' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('这个面板改过设置、加了指标或画了图，替换以后这些改动都没了。')

  // 取消：图还在，没换成提醒
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  await expect(charts(page)).toHaveCount(2)
  await expect(page.getByRole('region', { name: '提醒（窗格 2）' })).toHaveCount(0)

  // 再替换一次又问：RSI 还在（没有行情的图不画副图图例，改动还算数靠这一问看出来）；这次确认，换成提醒
  await replaceWith(lone, '提醒')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '替换', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('region', { name: '提醒（窗格 2）' })).toBeVisible()
  await expect(charts(page)).toHaveCount(1)
})

test('关闭其他只问一次，写明改过的有几个', async ({ page }) => {
  const rsi = [{ id: 'l-rsi', ref: 'rsi', hidden: false }]
  await seed(page, chartWidget('second-chart', rsi))
  await addRsi(pane(page, 1))

  // 在页签那一格的格子头右键（头部中间是工具条，有它自己的菜单，右键点在最大化按钮上）「关闭其他」：两张改过的图加上原样的面板一起关，只问一次
  await pane(page, 4).getByRole('button', { name: '最大化' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '关闭其他' }).click()
  const dialog = page.getByRole('dialog', { name: '关闭面板' })
  await expect(dialog).toContainText('要关的面板里有 2 个改过')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.kc-pane')).toHaveCount(1)
  await expect(charts(page)).toHaveCount(0)
})

test('关工作区标签也只问一次，取消后标签还在', async ({ page }) => {
  await seed(page, chartWidget('second-chart', [{ id: 'l-rsi', ref: 'rsi', hidden: false }]))
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  const tabs = page.getByRole('navigation', { name: '工作区' }).getByRole('link')
  await expect(tabs).toHaveCount(2)

  await page.getByRole('button', { name: '关闭工作区 1' }).click()
  const dialog = page.getByRole('dialog', { name: '关闭工作区' })
  await expect(dialog).toContainText('这个工作区里有 1 个面板改过')
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(tabs).toHaveCount(2)

  await page.getByRole('button', { name: '关闭工作区 1' }).click()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(tabs).toHaveCount(1)
})

test('叠着几个标签的格子里，改过的面板按 Delete：取消后焦点回到它，确认关掉后焦点落到相邻的标签', async ({ page }) => {
  // 默认工作区下方叠着几个面板的那一格（有「订单」），最后再叠一张加了 RSI 的图。存档只在还没有时放。
  const state = initialWorkspaceState()
  const workspace = activeWorkspace(state)
  const stacked = workspace.layout.panes.find((item) => item.widgets.some((widget) => widget.kind === 'orders'))!
  const before = stacked.widgets.length + 1
  const changed = chartWidget('changed-chart', [{ id: 'l-rsi', ref: 'rsi', hidden: false }])
  const raw = serializeWorkspaceState(addPaneWidget(state, workspace.id, stacked.id, changed))
  await page.addInitScript(
    ([key, value]) => {
      if (location.protocol === 'http:' && localStorage.getItem(key) === null) localStorage.setItem(key, value)
    },
    [WORKSPACE_STORAGE_KEY, raw] as const,
  )
  await page.goto('/')
  // 根路径先是开屏页（#1350），点「进入工作台」才到工作区；这几条用例在 #1350 之后一直过不去（origin/main 上同样失败）。
  await enterApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  const section = page.locator('.kc-pane', { has: page.getByRole('tab', { name: /订单/ }) })
  const tabs = section.getByRole('tab')
  await expect(tabs).toHaveCount(before)

  const last = tabs.last()
  await last.click()
  await last.focus()
  await page.keyboard.press('Delete')
  const dialog = page.getByRole('dialog', { name: '关闭面板' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  await expect(tabs).toHaveCount(before)
  await expect(last).toBeFocused()

  await page.keyboard.press('Delete')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(tabs).toHaveCount(before - 1)
  // 关掉的是最后一个，焦点落到新的最后一个（关掉以后的相邻标签），不是页面上
  await expect(tabs.last()).toBeFocused()
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
})
