// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import {
  activeWorkspace,
  addPaneWidget,
  initialWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
} from '../src/workspace/model'
import { openApp } from './enter-app'

// 焦点回位与焦点环（#471，审计 #470 的 O-01 到 O-04）：走完整界面，没有截图。
// 一律用真实按键：Tab 走到目标、回车或空格打开、Esc 关；不用 .focus() 把焦点塞过去
// （那样绕过了键盘用户真正走的路：打开时的焦点来源、focus-visible 的判定）。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

// 默认工作区第一张图。
const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

/** 全局焦点环（base.css 的 :focus-visible）：2px 实线，颜色是 --focus-ring。 */
async function focusRing(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--focus-ring)'
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
}

/** 焦点所在元素的轮廓：颜色、宽度、样式（用户看到的算出来的值）。 */
const outlineAtFocus = (page: Page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.activeElement!)
    return { color: style.outlineColor, width: style.outlineWidth, style: style.outlineStyle }
  })

/** 一直按 Tab（最多 limit 下）直到 locator 拿到焦点；走不到就让用例失败。 */
async function tabTo(page: Page, target: Locator, limit = 120) {
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return
  }
  throw new Error('Tab 走了很多下也没走到目标')
}

/** 面板工具条是 role=toolbar，整条只占一个 Tab 站，条内用方向键走：先 Tab 进条，再按 → 走到目标。 */
async function reachInToolbar(page: Page, target: Locator) {
  const toolbar = chart(page).getByRole('toolbar').first()
  for (let i = 0; i < 120; i += 1) {
    if (await toolbar.locator(':focus').count()) break
    await page.keyboard.press('Tab')
  }
  for (let i = 0; i < 60; i += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('ArrowRight')
  }
  throw new Error('方向键走了很多下也没走到目标')
}

async function openDefault(page: Page) {
  await openApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
}

test.describe('关掉对话框后焦点回到打开它的控件', () => {
  test('品种搜索：Esc', async ({ page }) => {
    await openDefault(page)
    const opener = chart(page).getByRole('button', { name: /^(选择品种|品种：)/ })
    await reachInToolbar(page, opener)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /品种/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: /品种/ })).toBeHidden()
    await expect(opener).toBeFocused()
  })

  test('指标：Esc', async ({ page }) => {
    await openDefault(page)
    const opener = chart(page).getByRole('button', { name: '指标', exact: true })
    await reachInToolbar(page, opener)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: '指标' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: '指标' })).toBeHidden()
    await expect(opener).toBeFocused()
  })

  // 转到日期（Alt+G / 图下方的「转到」）要有行情的图才开得了，完整界面里没有行情；它跟「补录成交」同走面板自己的对话框（ConsoleDialog + 面板宿主记下的入口），
  // 所以用不需要行情的「补录成交…」证明这一条路。
  test('面板自己的对话框（账户里的「补录成交…」）：Esc', async ({ page }) => {
    await openDefault(page)
    // 账户在右下那一格的页签里，先点开。
    await page.getByRole('tab', { name: /^账户/ }).click()
    const opener = page.getByRole('region', { name: /^账户/ }).getByRole('button', { name: '补录成交…' })
    await tabTo(page, opener)
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '补录成交' })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
  })
})

test('用窗格头部的「关闭」关掉叠着几个面板的窗格里的当前面板，焦点落到相邻的标签（跟 Delete 一样）', async ({
  page,
}) => {
  // 默认工作区左下的窗格叠着仓位、订单，再叠一个，关掉最后一个后少一个标签。存档只在还没有时放。
  const state = initialWorkspaceState()
  const workspace = activeWorkspace(state)
  const pane = workspace.layout.panes.find((item) => item.widgets.some((widget) => widget.kind === 'orders'))!
  const tabs = pane.widgets.length + 1
  const extra = { ...pane.widgets[0], id: 'extra-widget' }
  const raw = serializeWorkspaceState(addPaneWidget(state, workspace.id, pane.id, extra))
  await page.addInitScript(
    ([key, value]) => {
      if (location.protocol === 'http:' && localStorage.getItem(key) === null) localStorage.setItem(key, value)
    },
    [WORKSPACE_STORAGE_KEY, raw] as const,
  )
  await openDefault(page)
  const section = page.locator('.kc-pane', { has: page.getByRole('tab', { name: /订单/ }) })
  await section.getByRole('tab').last().click()
  await expect(section.getByRole('tab')).toHaveCount(tabs)
  await tabTo(page, section.getByRole('button', { name: '关闭' }))
  await page.keyboard.press('Enter')
  await expect(section.getByRole('tab')).toHaveCount(tabs - 1)
  await expect(section.getByRole('tab').nth(tabs - 2)).toBeFocused()
})

test.describe('焦点环', () => {
  test('图表绘图区：Tab 走到时是全局焦点环（2px，--focus-ring）', async ({ page }) => {
    await openDefault(page)
    await tabTo(page, chart(page).locator('.kc-chart-plot'))
    expect(await outlineAtFocus(page)).toEqual({ color: await focusRing(page), width: '2px', style: 'solid' })
  })

  test('文本框 .k-in（设置里的「搜索设置」）：Tab 走到时是全局焦点环', async ({ page }) => {
    await openDefault(page)
    await tabTo(page, page.getByRole('button', { name: '打开菜单' }))
    await page.keyboard.press('Enter')
    const settings = page.getByRole('menuitem', { name: /^设置/ })
    for (let i = 0; i < 12 && !(await settings.evaluate((element) => element === document.activeElement)); i += 1)
      await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('menu', { name: '设置' }).getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('Enter')
    const search = page.getByRole('textbox', { name: '搜索设置' })
    await expect(search).toBeVisible()
    if (!(await search.evaluate((element) => element === document.activeElement))) await tabTo(page, search, 10)
    expect(await outlineAtFocus(page)).toEqual({ color: await focusRing(page), width: '2px', style: 'solid' })
  })

  test('菜单项：键盘走到的那一项是全局焦点环', async ({ page }) => {
    await openDefault(page)
    await tabTo(page, page.getByRole('button', { name: '打开菜单' }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    const item = page.locator('.k-pop-item[data-highlighted]').first()
    await expect(item).toBeVisible()
    const style = await item.evaluate((element) => {
      const css = getComputedStyle(element)
      return { color: css.outlineColor, width: css.outlineWidth, style: css.outlineStyle }
    })
    expect(style).toEqual({ color: await focusRing(page), width: '2px', style: 'solid' })
  })
})
