// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

test.use({ baseURL: APP_ORIGIN })

test('浮层的分块取不到时只坏这个浮层，急停还在，恢复后重试能打开', async ({ page }) => {
  let blocked = true
  await page.route(/\/assets\/AppSettingsDialog-[^/]*\.js/, (route) => (blocked ? route.abort() : route.continue()))
  await openApp(page, '/', { firstScreen: true })
  const estop = page.getByRole('button', { name: /急停/ }).first()
  await expect(estop).toBeVisible()

  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const failed = page.getByRole('dialog', { name: '没加载出来' })
  await expect(failed).toBeVisible()
  await expect(page.getByText('Something went wrong!')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(failed).toBeHidden()
  await expect(estop).toBeVisible()

  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await expect(failed).toBeVisible()
  blocked = false
  await failed.getByRole('button', { name: '重试' }).click()
  await expect(page.getByText('外观', { exact: true }).first()).toBeVisible()
})
