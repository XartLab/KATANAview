// SPDX-License-Identifier: AGPL-3.0-only
import { test as base } from '@playwright/test'
import { chart, clickChartTool, expect, openAndConnect } from './journeys/app'
import { withAlertService, type SetTime } from './journeys/alert-service.mjs'
import { APP_ORIGIN } from './local-service-support'
import { FIXED_TIME } from './support'

// 指标提醒（#1991）：图上右键 RSI → 加提醒 → 收盘后由本机服务判，响了记在是哪根；图上改了参数，提醒跟着换。
// 服务用手动钟，一根一根往前拨；每次拨到收盘后 4 秒，那根已经重取确认过。

const test = base.extend<{ setTime: SetTime }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  setTime: async ({ page }, use) => {
    await withAlertService(APP_ORIGIN, FIXED_TIME, async (endpoint, advance) => {
      await page.addInitScript((service) => {
        Object.assign(window, {
          katanaDesktop: { service: () => Promise.resolve(service), onServiceChanged: () => () => {} },
        })
      }, endpoint)
      await page.clock.setFixedTime(FIXED_TIME)
      await use(async (time) => {
        await advance(time)
        await page.clock.setFixedTime(time)
      })
    })
  },
})

test('右键 RSI 加提醒：收盘后判定，响了记下是哪根；改参数后跟着换', async ({ page, setTime }) => {
  test.setTimeout(120_000)
  const legend = (text: string) => chart(page).locator('.kc-legend').filter({ hasText: text })
  const center = page.getByRole('region', { name: /^提醒/ })
  const mine = center.getByRole('grid', { name: '价格提醒' }).getByRole('row').filter({ hasText: 'SIM1USDT.P' })

  await openAndConnect(page)
  await chart(page)
    .getByRole('button', { name: /^指标( \d+)?$/ })
    .click()
  const picker = page.getByRole('dialog', { name: '指标' })
  await picker.getByRole('textbox', { name: '搜索指标' }).fill('RSI')
  await expect(picker.getByRole('option').first()).toContainText('RSI')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(legend('RSI 14')).toHaveCount(1)

  await legend('RSI 14').getByText('RSI 14').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^给「RSI 14 收盘」加提醒/ }).click()
  const dialog = page.getByRole('dialog', { name: '新建提醒' })
  await dialog.getByRole('spinbutton', { name: '数值' }).fill('50')
  await dialog.getByRole('spinbutton', { name: '数值' }).press('Tab')
  await dialog.getByRole('combobox', { name: '条件' }).click()
  await page.getByRole('option', { name: '穿越', exact: true }).click()
  await dialog.getByRole('button', { name: '创建提醒' }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '提醒' }).click()
  await expect(mine).toContainText('RSI 14 收盘 穿越 50')
  await expect(mine).toContainText('收盘后')
  await expect(mine).toContainText('生效')

  // 每次拨过一根 K 线（图是 15 分钟的），直到弹出提示。
  const toast = page.locator('.kc-toasts').filter({ hasText: 'RSI 14' })
  await expect(async () => {
    const now = await page.evaluate(() => Date.now())
    const span = 15 * 60_000
    await setTime(Math.floor(now / span) * span + span + 4000)
    await expect(toast).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 90_000, intervals: [0] })
  await expect(mine).toContainText('已触发')
  await center.getByRole('button', { name: /^触发记录/ }).click()
  await expect(center.getByRole('grid', { name: '触发记录' }).getByRole('row', { name: /SIM1USDT\.P/ })).toBeVisible()
  await center.getByRole('button', { name: /^提醒 / }).click()

  await clickChartTool(page, /^设置(?:…|$)/)
  await page.locator('.kc-dock-object.is-menu').click()
  await page
    .getByRole('menu', { name: /^设置对象/ })
    .getByRole('menuitemcheckbox', { name: /RSI/ })
    .click()
  const length = page.locator('.kc-dock').getByRole('spinbutton', { name: '长度', exact: true })
  await length.fill('21')
  await length.press('Enter')
  await expect(legend('RSI 21')).toHaveCount(1)
  await expect(mine).toContainText('RSI 21 收盘 穿越 50')
  await expect(mine).toContainText('原来是 RSI 14')
})
