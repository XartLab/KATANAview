// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { startFakeNasdaq, type FakeNasdaq } from '../packages/service/src/dev/fake-nasdaq.ts'
import { openViaService, startService, type TestService } from './service-feed-support'

// 经济日历（#634）：真的服务进程（纳斯达克连接器指向本机假上游）、真的 WebSocket、内置工具「经济日历」。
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

const panel = { kind: 'analysis', settings: { tool: 'economic-calendar' }, connections: [], width: 900, height: 520 }
const events = (page: Page) => page.locator('.kc-an-table tbody tr:not(.kc-an-table-group):not(.is-empty)')

test('经济日历：事件按日分组出现，改重要度行数跟着变', async ({ page }) => {
  fake = await startFakeNasdaq()
  service = await startService({ KATANA_MACRO: JSON.stringify({ url: fake.url }) })
  await openViaService(page, () => service!.main(), panel)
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
  service = await startService()
  await openViaService(page, () => service!.main(), panel)
  await expect(page.locator('#pane')).toContainText('macro.calendar', { timeout: 20_000 })
  await expect(events(page)).toHaveCount(0)
})
