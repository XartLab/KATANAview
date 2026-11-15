// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME } from './support'
import { openApp } from './enter-app'

// 命令搜索（#697）：Ctrl / ⌘ + K 打开，打「布林」回车，图例里出现布林带；打「趋势线」回车，图上拿起趋势线（图下的状态条写着它）。
// 走完整界面（命令搜索挂在外壳上），连上测试车道的模拟行情，跟无障碍回归（a11y-regression.spec.ts）同一个起法。没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

/** 默认工作区，本机服务（测试车道，时间固定）连着，模拟行情接上，图表打开第一个品种。 */
async function openWorkspace(page: Page) {
  const lane = await lanes.create(FIXED_TIME)
  made.set(page, lane)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(FIXED_TIME)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => document.fonts.ready)
}

/** 按 Ctrl+K（Linux 上 Mod 是 Ctrl），等命令搜索的输入框拿到焦点。 */
async function openQuickSearch(page: Page) {
  await page.keyboard.press('Control+KeyK')
  const input = page.getByRole('combobox', { name: '命令搜索' })
  await expect(input).toBeVisible()
  await expect(input).toBeFocused()
  return input
}

test('Ctrl+K 打开命令搜索，「布林」回车后图例里出现布林带（BB 20 2）', async ({ page }) => {
  await openWorkspace(page)
  const legend = chart(page).locator('.kc-legend')
  // 图例里指标那一行写简称与参数（布林带是「BB 20 2 收盘」），全名在悬停提示里
  const bollinger = legend.getByTitle('布林带', { exact: true })
  await expect(bollinger).toHaveCount(0)

  const input = await openQuickSearch(page)
  await input.fill('布林')
  // 用户看到的第一行（选中的那行）就是布林带指标
  const selected = page.getByRole('option', { selected: true })
  await expect(selected).toContainText('布林带')
  await expect(selected).toContainText('添加指标')
  await page.keyboard.press('Enter')

  // 命令搜索关上，图例多出一行布林带
  await expect(page.getByRole('dialog', { name: '命令搜索' })).toHaveCount(0)
  await expect(bollinger).toBeVisible()
  await expect(bollinger).toContainText('BB 20 2')
})

test('「趋势线」回车后图上拿起趋势线，Ctrl+K 再按一次关上；空框里列出最近用过的', async ({ page }) => {
  await openWorkspace(page)
  const armed = chart(page).locator('.kc-chart-armed')
  await expect(armed).toHaveCount(0)

  const input = await openQuickSearch(page)
  await input.fill('趋势线')
  await expect(page.getByRole('option', { selected: true })).toContainText('画图工具')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: '命令搜索' })).toHaveCount(0)
  // 图下的状态条写着拿着的工具与怎么落点（跟点绘图栏拿起来一样），看得见、有尺寸
  await expect(armed).toBeVisible()
  await expect(armed).toContainText('趋势线')
  await expect(armed).toContainText('单击图表落点')
  expect((await armed.boundingBox())!.width).toBeGreaterThan(40)

  // 再打开：空框里「最近」第一条是刚选的趋势线；Ctrl+K 再按一次关上
  await openQuickSearch(page)
  await expect(page.getByRole('group', { name: '最近' }).getByRole('option').first()).toContainText('趋势线')
  await page.keyboard.press('Control+KeyK')
  await expect(page.getByRole('dialog', { name: '命令搜索' })).toHaveCount(0)
})

test('打开的命令搜索没有新的无障碍违规', async ({ page }) => {
  await openWorkspace(page)
  const input = await openQuickSearch(page)
  await input.fill('图表')
  await expect(page.getByRole('option').first()).toBeVisible()
  expect(await a11yProblems(page, 'quick-search')).toEqual([])
})

test('设置窗这类模态窗口开着时 Ctrl+K 不开命令搜索（窗口外是惰性的，不叠两层抢焦点）', async ({ page }) => {
  await openWorkspace(page)
  const input = await openQuickSearch(page)
  await input.fill('提示音')
  await page.keyboard.press('Enter')
  const settings = page.getByRole('navigation', { name: '设置页' })
  await expect(settings.locator('[aria-current="true"]')).toHaveText('声音')
  await expect(page.getByRole('combobox', { name: '命令搜索' })).toHaveCount(0)

  await settings.getByRole('button', { name: '声音' }).click()
  await page.keyboard.press('Control+KeyK')
  // browser-practice-allow fixed-wait: 证明设置页里按 Ctrl+K 不会打开命令搜索（负向断言），没有「没发生」的状态可等
  await page.waitForTimeout(300)
  await expect(page.getByRole('combobox', { name: '命令搜索' })).toHaveCount(0)
  await expect(settings.getByRole('button', { name: '声音' })).toBeFocused()
})
