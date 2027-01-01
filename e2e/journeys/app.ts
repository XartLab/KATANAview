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
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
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
/** 图表的工具条：始终取图表所在窗格的头部。 */
export const chartBar = (page: Page) => page.locator('.kc-panel:has(.kc-chart-plot) .kc-panel-header').first()

/**
 * 点图表工具条上的按钮；工具条窄了把它收进「更多工具」时，走真实路径：打开「更多工具」菜单，点里面同名的一项。
 * 刚打开或刚刷新时工具条要量一次宽度才决定收哪些：量完之前看到的按钮可能马上收走，点不到就按量完以后的样子重来。
 * 按钮是开关（回放）时给 done：点击已经生效、但那次 click 在 2 秒内没等到返回，重来会把它再点回去，所以每次重来前先看是不是已经成了。
 */
export async function clickChartTool(page: Page, name: string | RegExp, done?: () => Promise<boolean>) {
  await expect(async () => {
    if (done && (await done())) return
    const direct = chartBar(page).getByRole('button', { name })
    if (await direct.isVisible()) return await direct.click({ timeout: 2_000 })
    const menu = page.getByRole('menu', { name: '更多工具' })
    if (!(await menu.isVisible()))
      await chartBar(page).getByRole('button', { name: '更多工具' }).click({ timeout: 2_000 })
    await menu.getByRole('menuitem', { name }).click({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
}

/** 退场中的菜单仍会拦截发给新弹窗的 Escape，等它卸载再继续（#3111）。 */
export async function waitForNewMenuClosed(page: Page) {
  await expect(page.getByRole('menu', { name: '新建', exact: true, includeHidden: true })).toHaveCount(0)
}

export async function addPanel(page: Page, name: string) {
  const trigger = page.getByRole('button', { name: '新建', exact: true })
  await trigger.click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name, exact: true }).click()
  await waitForNewMenuClosed(page)
  // Radix FocusScope 在卸载后才异步还焦点。此时开下一个菜单，焦点一回来就会把它关掉（#3111）。
  await expect(trigger).toBeFocused()
}

/**
 * 把面板加到市场深度那一格里，拖到那一格的下边缘分成独立的一格。
 * 落点要在下边缘区（格子最下面 25%）里；页签条已搬到标题栏（#2144），底边不再有页签条，取离底边 10 像素：格子矮时 40 像素会越出 25% 的边区而落成并页签。
 * 新开的面板跟着那一格当前页签的联动组走（首屏是联动组 A，品种跟着组），所以不用再手动接进联动组。
 */
export async function addPanelBelowDepth(page: Page, name: string) {
  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await addPanel(page, name)
  const tab = page.getByRole('tab', { name: new RegExp(`^${name}`) })
  await expect(tab).toBeVisible()
  const from = (await tab.boundingBox())!
  const cell = (await page.getByRole('region', { name: new RegExp(`^${name}`) }).boundingBox())!
  await page.mouse.move(from.x + 20, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y - 30, { steps: 5 })
  await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height - 10, { steps: 10 })
  await page.mouse.up()
  // 拖走以后原来那一格的前台落到了别的页签：切回市场深度。
  await page.getByRole('tab', { name: /^市场深度/ }).click()
}

/** 打开应用，用首屏的「连接模拟行情」连上，等到图表认出品种。 */
export async function openAndConnect(page: Page) {
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chartBar(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
}

/** 打开「连接」窗。入口只有主菜单 › 连接；入口再搬家只改这里。 */
export async function openConnectionWindow(page: Page) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '连接', exact: true }).click()
}

/** 新工作区默认直接提交。要核对确认框的流程，先从面板设置里打开名义价值门槛。 */
export async function setConfirmAbove(page: Page, amount: string) {
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  await ticket.getByRole('button', { name: '面板菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const threshold = page.getByRole('textbox', { name: '超过这个名义价值要确认' })
  await threshold.fill(amount)
  await expect(threshold).toHaveValue(amount)
  await page.getByRole('button', { name: '关闭设置', exact: true }).click()
  await expect(threshold).toBeHidden()
}

/** 把这条流程的车道和浏览器的时钟一起拨到 time（服务那头先拨，返回时该推的行情已经在路上）。 */
export async function setTime(page: Page, lane: Lane, time: number) {
  await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}
