// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import {
  FAKE_ALPACA_KEY,
  FAKE_ALPACA_SECRET,
  createFakeAlpaca,
  type FakeAlpaca,
} from '../packages/service/src/dev/fake-alpaca.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'
import { FIXED_TIME } from './support'

// 美股 Alpaca 在整个应用里的样子（#1995）：没配密钥时「连接」窗里有它，写「还没配置」，药丸里没有假的连接数；
// 添加表单里能选「美股（Alpaca）」，只要 Key 与 Secret 两项。真的服务进程 + 本机的假 Alpaca。

test.beforeEach(() => test.setTimeout(120_000))
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

let service: TestService | null = null
let fake: FakeAlpaca | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

const dialog = (page: Page) => page.getByRole('dialog', { name: '连接管理' })

test('在「连接」里添加美股（Alpaca）：表单只要 Key 与 Secret；密钥不对不存；对了行情灯亮；断开后行情灯灭', async ({
  page,
}) => {
  fake = await createFakeAlpaca()
  service = await startServiceFor(APP_ORIGIN, { KATANA_ALPACA: JSON.stringify({ endpoints: fake.endpoints }) })
  const lane = await service.lane(FIXED_TIME)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await openApp(page)
  await page.locator('.kc-service-status').click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  await expect(dialog(page)).toBeVisible()

  await dialog(page).getByRole('button', { name: '添加', exact: true }).click()
  await expect(page.getByRole('button', { name: /^美股（Alpaca）/ })).toBeVisible()
  const form = dialog(page).getByRole('form', { name: '添加连接' })
  await page.getByRole('button', { name: /^美股（Alpaca）/ }).click()
  await expect(form.getByLabel('API Key')).toBeVisible()
  await expect(form.getByLabel('Secret')).toBeVisible()
  await expect(form.getByLabel('Passphrase')).toHaveCount(0)
  // 没有配置时一个请求也没往 Alpaca 发
  expect(fake.requests).toHaveLength(0)

  // 密钥不对：验证不过，原因写在表单里，列表没有多一行
  await form.getByLabel('API Key').fill(FAKE_ALPACA_KEY)
  await form.getByLabel('Secret').fill('wrongsecretvalue0000')
  await form.getByRole('button', { name: '连接', exact: true }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(form.getByRole('alert')).not.toContainText('wrongsecretvalue0000')
  await expect(dialog(page).getByRole('listitem', { name: /美股（Alpaca）/ })).toHaveCount(0)

  // 密钥对：存下并连上，列表里多一行，行情那盏灯亮；账户与能否下单这一版没有
  await form.getByLabel('Secret').fill(FAKE_ALPACA_SECRET)
  await form.getByRole('button', { name: '连接', exact: true }).click()
  const row = dialog(page).getByRole('listitem', { name: /美股（Alpaca）/ })
  await expect(row).toBeVisible()
  await expect(row.getByRole('img', { name: /^行情：已连接/ })).toBeVisible({ timeout: 20_000 })
  await expect(row.getByRole('img', { name: /^账户：不适用/ })).toBeVisible()
  await expect(row.getByRole('img', { name: /^能否下单：不适用/ })).toBeVisible()

  // 断开：行情灯不再是已连接，服务那头把密钥交还（数据源回到「还没配置」，不出数据）
  await row.getByRole('button', { name: /^断开/ }).click()
  await expect(row.getByRole('img', { name: /^行情：已断开/ })).toBeVisible({ timeout: 20_000 })
})
