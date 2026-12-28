// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

test.use({ baseURL: APP_ORIGIN })

async function editor(page: Page) {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  // 测试视口窄，只摆聚焦的那一格：从区域页签切到编辑器。
  await page.getByRole('navigation', { name: '工作区区域' }).getByRole('button', { name: '脚本编辑器' }).click()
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

test('切换语言后继续写，刷新仍是修改后的完整脚本', async ({ page }) => {
  await openApp(page, '/', { firstScreen: true })
  const input = await editor(page)
  await input.fill('strategy("B")')
  await page.getByRole('button', { name: '立即保存' }).click()
  await expect(page.locator('.kc-editor-status')).toContainText('已保存')
  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await page.getByText('外观', { exact: true }).first().click()
  await page.getByText('English', { exact: true }).first().click()
  await page.keyboard.press('Escape')
  const english = page.getByRole('textbox', { name: /Pine script/i })
  await english.press('Control+End')
  await page.keyboard.insertText(' //x')
  await english.press('Control+s')
  await expect(page.locator('.kc-editor-status')).toContainText('Saved')
  await page.reload()
  await expect(english).toHaveText('strategy("B") //x')
})

test('停笔保存前关掉标签页，重新打开原工作区仍有刚输入的文字', async ({ page, context }) => {
  await openApp(page, '/', { firstScreen: true })
  const input = await editor(page)
  await input.fill('strategy("原稿")')
  await page.getByRole('button', { name: '立即保存' }).click()
  await expect(page.locator('.kc-editor-status')).toContainText('已保存')
  const url = page.url()
  const reopened = await context.newPage()
  await input.fill('strategy("关页前")')
  await page.close()
  await reopened.goto(url)
  await expect(reopened.getByRole('textbox', { name: 'Pine 脚本' })).toHaveText('strategy("关页前")')
})
