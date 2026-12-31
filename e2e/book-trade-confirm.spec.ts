// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { openApp } from './enter-app'
import { connectionDialog, openCryptoPaper } from './journeys/agent-kit'
import { newFromTemplate } from './new-from-template'

// 订单簿「点击下单」：交易条默认收成一行，要确认的单也得当场弹出确认框；展开后平仓超过门槛同样要弹。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const START = Date.parse('2026-09-30T02:00:00Z')
const test = base.extend<{ lane: Lane }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  lane: async ({ page }, use) => {
    const lane = await lanes.create(START)
    await page.clock.setFixedTime(START)
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
      })
    }, lane.endpoint)
    await use(lane)
    await lanes.remove(lane).catch(() => {})
  },
})

test('订单簿点击下单：交易条收着也弹确认框，确认才成交，平仓同样先确认', async ({ page, lane }, info) => {
  test.setTimeout(120_000)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await page.getByRole('button', { name: /个连接/ }).click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  await openCryptoPaper(connectionDialog(page))
  await page.keyboard.press('Escape')
  await newFromTemplate(page, '交易')

  const main = page.getByRole('main')
  const book = main.getByRole('region', { name: /^订单簿/ })
  const quick = book.getByRole('group', { name: '快捷交易' })
  await book.getByRole('button', { name: '点击下单' }).click()
  await expect(quick).toBeVisible()
  // 门槛是用户设置里的「超过这个名义价值要确认」；这里填小，最小数量也超过。
  await page.evaluate(() => {
    const key = 'katana.console.prefs.v1'
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}') as object
    localStorage.setItem(key, JSON.stringify({ ...prefs, confirmAbove: '0.5' }))
  })
  await page.reload()

  const buy = quick.getByRole('button', { name: /^市价买/ })
  const confirm = page.getByRole('dialog', { name: /^确认买入/ })
  await expect(quick.getByRole('button', { name: /^更多/ })).toBeVisible()
  await expect(buy).toBeEnabled()
  await buy.click()
  await expect(confirm).toBeVisible()
  await page.screenshot({ path: info.outputPath('collapsed-confirm.png') })
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(confirm).toBeHidden()
  // 取消了就没有了：展开时不会再冒出来。
  await quick.getByRole('button', { name: /^更多/ }).click()
  await expect(quick.getByRole('button', { name: '收起' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const close = quick.getByRole('button', { name: '平仓' })
  await expect(close).toBeDisabled()

  await buy.click()
  await confirm.getByRole('button', { name: '买入', exact: true }).click()
  await expect(confirm).toBeHidden()
  await lanes.setTime(lane, START + 60_000)
  await page.clock.setFixedTime(START + 60_000)
  await expect(close).toBeEnabled({ timeout: 20_000 })
  await close.click()
  await expect(page.getByRole('dialog', { name: /平仓/ })).toBeVisible()
  await page.screenshot({ path: info.outputPath('close-confirm.png') })
})
