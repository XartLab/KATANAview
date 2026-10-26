// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { a11yProblems } from './a11y'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, PAGE_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 主要场景的无障碍回归（#475，审计 #470）：走完整界面，连上测试车道的模拟行情，在每个场景里对整页跑 axe（e2e/a11y.ts）。
// 新违规让用例失败；#470 里还没修的已知项列在 e2e/a11y.ts 的 KNOWN，每条写票号。没有截图，只断言 axe 的结果。
// 视口 2400：默认工作区左右各半（#492），图表只占一半宽，窄了工具条会收进「更多工具」，找不到品种按钮。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 2400, height: 1100 } })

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
  await page.goto('/')
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
  // 图表画上了数据再扫。
  // 默认工作区（账户首屏，#492）里自选是图表后面的页签，不在首屏：这里等账户和运行中心画上。
  await expect(page.getByRole('region', { name: /^账户/ })).toBeVisible()
  await expect(page.getByRole('region', { name: /^运行中心/ })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

const expectNoProblems = async (page: Page, scene: string) => expect(await a11yProblems(page, scene)).toEqual([])

test('默认工作区（连上行情）', async ({ page }) => {
  await openWorkspace(page)
  await expectNoProblems(page, 'workspace')
})

test('主菜单', async ({ page }) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: '打开菜单' }).click()
  await expect(page.getByRole('menu', { name: '打开菜单' })).toBeVisible()
  await expectNoProblems(page, 'main-menu')
})

test('「+ 新小部件」：新建菜单里展开新面板目录', async ({ page }) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).click()
  await page.getByRole('menuitem', { name: /^终端/ }).click()
  await expect(page.getByRole('menuitem', { name: '下单面板' })).toBeVisible()
  await expectNoProblems(page, 'new-widget')
})

test('连接窗口', async ({ page }) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '连接', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('listitem').first()).toBeVisible()
  await expectNoProblems(page, 'connections')
})

test('设置窗口', async ({ page }) => {
  await openWorkspace(page)
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: /^设置/ }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem').first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectNoProblems(page, 'settings')
})

test('图表设置（面板右边的设置栏）', async ({ page }) => {
  await openWorkspace(page)
  await chart(page).getByRole('button', { name: '设置', exact: true }).first().click()
  await expect(page.locator('.kc-dock')).toBeVisible()
  await expectNoProblems(page, 'chart-settings')
})

test('品种选择器', async ({ page }) => {
  await openWorkspace(page)
  await chart(page)
    .getByRole('button', { name: /^品种：/ })
    .click()
  await expect(page.getByRole('dialog', { name: /品种/ })).toBeVisible()
  await expect(page.getByRole('grid', { name: '资产' }).getByRole('row').first()).toBeVisible()
  await expectNoProblems(page, 'symbol-search')
})

// 下单面板与分析组件在面板测试台里看（e2e/harness/panel.html，同一套面板、同样接测试车道的模拟行情）：
// 完整界面里下单面板只有「没有在回放」的空态、分析组件要先联动一个品种，测试台能直接摆出有内容的样子。
test.describe('面板测试台', () => {
  test.use({ baseURL: PAGE_ORIGIN })

  test('下单面板（有回放账户的下单表单）', async ({ page }) => {
    await openPanel(page, { kind: 'orderTicket', symbol: SIM1, width: 420, height: 620 })
    await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), FIXED_TIME - 3_600_000)
    await page.evaluate((instrument) => {
      const result = window.panelHarness.execution.openReplayAccount({
        name: '回放',
        instrument,
        currency: 'USDT',
        initialCash: '10000',
        commissionRate: '0.0004',
      })
      if (!result.ok) throw new Error(result.message)
    }, SIM1)
    const pane = page.locator('#pane')
    await expect(pane.getByRole('button', { name: '限价', exact: true })).toBeVisible()
    await expect(pane.getByLabel('数量', { exact: true })).toBeVisible()
    await expectNoProblems(page, 'order-ticket')
  })

  test('分析组件', async ({ page }) => {
    await openPanel(page, { kind: 'analysis', symbol: SIM1, group: 'A', width: 560, height: 360 })
    await expect(page.locator('.kc-an-readout').first()).toBeVisible()
    await expect(
      page.locator('.kc-an-readout').filter({ hasText: '最新价' }).locator('.kc-an-readout-value'),
    ).not.toHaveText('—')
    await expect(page.locator('.kc-an-hist rect.is-up')).not.toHaveCount(0)
    await expectNoProblems(page, 'analysis')
  })
})
