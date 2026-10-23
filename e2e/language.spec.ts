// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'

// 界面语言（#382）：设置 › 外观里点 English，已经搬过的文案当场变英文、<html lang> 跟着改，页面不重载；点回简体中文写回中文。
// 断言用户看到的文字。现在只有语言这一项搬过，其余文案仍是中文（分批搬）。

test('language-switch: 设置 › 外观里切到 English 当场变英文，不重载页面', async ({ page }) => {
  await page.goto('/agents.html?appearance')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  const html = page.locator('html')
  await expect(html).toHaveAttribute('lang', 'zh-CN')
  await expect(dialog.getByText('界面语言', { exact: true })).toBeVisible()
  // 打个记号：页面重载了记号就没了。
  await page.evaluate(() => Object.assign(window, { keptPage: true }))

  await dialog.getByRole('group', { name: '界面语言' }).getByRole('button', { name: 'English' }).click()
  await expect(html).toHaveAttribute('lang', 'en')
  const languages = dialog.getByRole('group', { name: 'Language' })
  await expect(languages).toBeVisible()
  await expect(languages.getByRole('button', { name: 'System' })).toBeVisible()
  await expect(dialog.getByText('Language', { exact: true })).toBeVisible()
  await expect(dialog.getByText('界面语言', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { keptPage?: boolean }).keptPage)).toBe(true)

  await languages.getByRole('button', { name: '简体中文' }).click()
  await expect(html).toHaveAttribute('lang', 'zh-CN')
  await expect(dialog.getByText('界面语言', { exact: true })).toBeVisible()
})
