// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { startFakeNasdaq, type FakeNasdaq } from '../packages/service/src/dev/fake-nasdaq.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'

// 经济日历（#634，#2058 起它由内置扩展包 macro-calendar 提供）：整个应用、真的服务进程（纳斯达克连接器指向本机假上游）、真的 WebSocket，
// 从「新面板」菜单放进工作区，走的就是扩展包的目录合并。
// 假上游的事件是确定性的高 / 中 / 低混合；断言用户看到的行数随重要度变化，没连数据源时写明缺什么。在 dpr-1 里串行跑一遍。

test.describe.configure({ mode: 'serial' })

let service: TestService | null = null
let fake: FakeNasdaq | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 1000 } })

/** 打开应用（页面连服务的主身份：扩展包的接口只给它），从「新面板」菜单放一个经济日历。 */
async function openCalendar(page: Page, env: Record<string, string> = {}) {
  service = await startServiceFor(APP_ORIGIN, env)
  const endpoint = service.main()
  await page.addInitScript((value) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(value), onServiceChanged: () => () => {} },
    })
  }, endpoint)
  await openApp(page)
  await page.getByRole('button', { name: '新建' }).first().click()
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: /^经济日历/ }).click()
}
const events = (page: Page) => page.locator('.kc-an-table tbody tr:not(.kc-an-table-group):not(.is-empty)')

test('经济日历：事件按日分组出现，改重要度行数跟着变', async ({ page }) => {
  fake = await startFakeNasdaq()
  await openCalendar(page, { KATANA_MACRO: JSON.stringify({ url: fake.url }) })
  await expect(events(page).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.kc-an-table tr.kc-an-table-group').first()).toBeVisible()
  const medium = await events(page).count()
  expect(medium).toBeGreaterThan(0)
  await page.getByRole('combobox', { name: '重要度' }).click()
  await page.getByRole('option', { name: '仅高' }).click()
  await expect.poll(() => events(page).count()).toBeLessThan(medium)
  const high = await events(page).count()
  expect(high).toBeGreaterThan(0)
  await page.getByRole('combobox', { name: '重要度' }).click()
  await page.getByRole('option', { name: '全部' }).click()
  await expect.poll(() => events(page).count()).toBeGreaterThan(medium)
  expect(fake.requests.length).toBeGreaterThan(0)
})

test('经济日历：没有提供数据的连接时写明缺的数据集，不放样本', async ({ page }) => {
  await openCalendar(page)
  await expect(page.getByRole('tabpanel', { name: /分析组件/ })).toContainText('macro.calendar', { timeout: 20_000 })
  await expect(events(page)).toHaveCount(0)
})
