// SPDX-License-Identifier: AGPL-3.0-only
// 流程测试（#814）共用的步骤：走完整界面（根目录的开发服务器），从全新的浏览器起步，经界面把前提搭起来。
// 行情只走本机服务的测试车道（时间固定，见 e2e/lanes.ts）；不往存储里预先塞工作区。
import { expect, test as base, type Page } from '@playwright/test'
import { laneClient, type Lane } from '../lanes'
import { APP_ORIGIN, SERVICE_URL } from '../local-service-support'
import { FIXED_TIME } from '../support'
import { openApp } from '../enter-app'

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')

/**
 * 每个流程一条车道：整个应用连本机服务时拿到的就是这条车道（时间固定在 FIXED_TIME），用完删掉。
 * 地址与视口写成夹具，不用模块顶层的 test.use：那只对第一个引入本模块的 spec 生效，同一进程里的第二条流程会落回面板测试台的地址。
 */
export const test = base.extend<{ lane: Lane; barsOnly: boolean }>({
  /** 这条车道的模拟行情只给 K 线（用 test.use({ barsOnly: true }) 打开，#970）。 */
  barsOnly: [false, { option: true }],
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  lane: async ({ page, barsOnly }, use) => {
    const lane = await lanes.create(FIXED_TIME, { barsOnly })
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(FIXED_TIME)
    await use(lane)
    await lanes.remove(lane).catch(() => {})
  },
})

export { expect }

/** 默认工作区里的第一张图表。 */
export const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

/**
 * 点图表工具条上的按钮；工具条窄了把它收进「更多工具」时，走真实路径：打开「更多工具」菜单，点里面同名的一项。
 * 刚打开或刚刷新时工具条要量一次宽度才决定收哪些：量完之前看到的按钮可能马上收走，点不到就按量完以后的样子重来。
 */
export async function clickChartTool(page: Page, name: string | RegExp) {
  await expect(async () => {
    const direct = chart(page).getByRole('button', { name })
    if (await direct.isVisible()) return await direct.click({ timeout: 2_000 })
    const menu = page.getByRole('menu', { name: '更多工具' })
    if (!(await menu.isVisible())) await chart(page).getByRole('button', { name: '更多工具' }).click({ timeout: 2_000 })
    await menu.getByRole('menuitem', { name }).click({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
}

/** 图表那一格的页签条里的第一个页签（页签名是品种，不叫「图表」）：自选在前台时点它回到图表。 */
export const showChart = (page: Page) =>
  page
    .getByRole('tablist')
    .filter({ has: page.getByRole('tab', { name: /^自选/ }) })
    .getByRole('tab')
    .first()
    .click()

/** 把面板加到账户那一格里，拖到那一格的下边缘分成独立的一格，再接进联动组 A（新开的面板默认不联动）。 */
export async function addPanelBelowAccounts(page: Page, name: string) {
  await page.getByRole('region', { name: /^账户/ }).click()
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name, exact: true }).click()
  const tab = page.getByRole('tab', { name: new RegExp(`^${name}`) })
  await expect(tab).toBeVisible()
  const from = (await tab.boundingBox())!
  const cell = (await page.getByRole('region', { name: new RegExp(`^${name}`) }).boundingBox())!
  await page.mouse.move(from.x + 20, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y - 30, { steps: 5 })
  await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height - 20, { steps: 10 })
  await page.mouse.up()
  const region = page.getByRole('region', { name: new RegExp(`^${name}`) })
  await region.getByRole('button', { name: '不联动' }).click()
  await page.getByRole('menu').getByText('联动组 A', { exact: true }).click()
  await page.keyboard.press('Escape')
}

/** 打开应用，用首屏的「连接模拟行情」连上，等到图表认出品种。 */
export async function openAndConnect(page: Page) {
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
}

/** 把这条流程的车道和浏览器的时钟一起拨到 time（服务那头先拨，返回时该推的行情已经在路上）。 */
export async function setTime(page: Page, lane: Lane, time: number) {
  await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}
