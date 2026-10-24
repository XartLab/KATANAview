// SPDX-License-Identifier: AGPL-3.0-only
// 流程测试（#814）共用的步骤：走完整界面（根目录的开发服务器），从全新的浏览器起步，经界面把前提搭起来。
// 行情只走本机服务的测试车道（时间固定，见 e2e/lanes.ts）；不往存储里预先塞工作区。
import { expect, test as base, type Page } from '@playwright/test'
import { laneClient, type Lane } from '../lanes'
import { APP_ORIGIN, SERVICE_URL } from '../local-service-support'
import { FIXED_TIME } from '../support'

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

/** 打开应用，用首屏的「连接模拟行情」连上，等到图表认出品种。 */
export async function openAndConnect(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
}

/** 把这条流程的车道和浏览器的时钟一起拨到 time（服务那头先拨，返回时该推的行情已经在路上）。 */
export async function setTime(page: Page, lane: Lane, time: number) {
  await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}
