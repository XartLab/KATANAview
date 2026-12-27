// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

test.use({ baseURL: APP_ORIGIN })

async function editor(page: Page) {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  const input = page.getByRole('textbox', { name: 'Pine 脚本' })
  await expect(input).toBeVisible()
  return input
}

test('冲突稿还没保存就刷新，重新打开后两份都在', async ({ page, context }) => {
  await openApp(page, '/', { firstScreen: true })
  const first = await editor(page)
  await first.fill('strategy("原稿")')
  await page.getByRole('button', { name: '立即保存' }).click()
  await expect(page.locator('.kc-editor-status')).toContainText('已保存')
  const other = await context.newPage()
  await openApp(other, '/', { firstScreen: true })
  const second = await editor(other)
  await expect(second).toHaveText('strategy("原稿")')
  await second.fill('strategy("D")')
  await first.fill('strategy("A")')
  await page.getByRole('button', { name: '立即保存' }).click()
  await expect(page.locator('.kc-editor-status')).toContainText('已保存')
  await other.reload()
  await expect(second).toHaveText('strategy("D")')
  await expect(other.locator('.kc-editor-tabs')).toContainText('冲突副本')
  await page.reload()
  await expect(first).toHaveText('strategy("A")')
})
