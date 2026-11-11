// SPDX-License-Identifier: AGPL-3.0-only
import { FIXED_TIME } from '../support'
import { expect, openAndConnect, setTime, test } from './app'

// 列表告警（自选第 4、16 项）：连上模拟行情，在自选的列表名菜单里「在列表上添加提醒…」设一个小幅度，
// 行情推来后弹出提示、写进触发记录，提示里带着列表名；关掉再设不会同一天重复弹。断言的是用户看到的：菜单项的字、弹出的提示。

test('列表告警：设了以后行情到幅度就弹提示，带列表名', async ({ page, lane }) => {
  const watchlist = page.getByRole('region', { name: /^自选/ })
  await openAndConnect(page)
  await expect(watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })).toBeVisible()

  await watchlist.getByRole('button', { name: /^列表：/ }).click()
  await page.getByRole('menuitem', { name: '在列表上添加提醒…' }).click()
  const dialog = page.getByRole('dialog', { name: /^列表提醒/ })
  const amount = dialog.getByRole('spinbutton', { name: '涨跌幅' })
  await expect(amount).toHaveValue(/^5/)
  await amount.fill('0.1')
  await amount.press('Enter')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toHaveCount(0)

  await watchlist.getByRole('button', { name: /^列表：/ }).click()
  await expect(page.getByRole('menuitem', { name: /^列表提醒…（0\.1%）/ })).toBeVisible()
  await page.keyboard.press('Escape')

  await setTime(page, lane, FIXED_TIME + 30_000)
  const toast = page.locator('.kc-toast').filter({ hasText: /列表「/ })
  await expect(toast.first()).toBeVisible({ timeout: 20_000 })
  await expect(toast.first()).toContainText(/(上涨|下跌) 0\.1% \/ 1 天/)
})
