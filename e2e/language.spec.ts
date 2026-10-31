// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { interfaceLanguageGroup } from './language-support'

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

  await interfaceLanguageGroup(dialog).getByRole('button', { name: 'English' }).click()
  await expect(html).toHaveAttribute('lang', 'en')
  const languages = interfaceLanguageGroup(dialog)
  await expect(languages).toHaveAccessibleName('Language')
  await expect(languages.getByRole('button', { name: 'System' })).toBeVisible()
  await expect(dialog.getByText('Language', { exact: true })).toBeVisible()
  await expect(dialog.getByText('界面语言', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { keptPage?: boolean }).keptPage)).toBe(true)

  await languages.getByRole('button', { name: '简体中文' }).click()
  await expect(html).toHaveAttribute('lang', 'zh-CN')
  await expect(dialog.getByText('界面语言', { exact: true })).toBeVisible()
})

// 检查模式（#1469）：设置 › 外观里打开，语言里多一个「文案 id」；选它每段文字显示成 ⟦#哈希⟧，切回中文恢复原样。
// 主菜单里的字（走整个应用）在 e2e/language-inspect.spec.ts；这里在设置页本身断言。
test('inspect-mode: 打开检查模式才有「文案 id」，选它设置页的字变成 ⟦#哈希⟧，切回中文恢复', async ({ page }) => {
  await page.goto('/agents.html?appearance')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  const languages = interfaceLanguageGroup(dialog)
  await expect(languages).toHaveAccessibleName('界面语言')
  await expect(languages.getByRole('button', { name: 'English' })).toBeVisible()
  await expect(languages.getByRole('button', { name: '文案 id' })).toHaveCount(0) // 关着的时候没有

  await dialog.getByRole('switch', { name: '检查模式' }).click()
  await languages.getByRole('button', { name: '文案 id' }).click()
  await expect(dialog.getByText('界面语言', { exact: true })).toHaveCount(0)
  const label = dialog.getByText(/^⟦#[A-Za-z0-9_-]{6}⟧$/).first()
  await expect(label).toBeVisible()
  expect((await label.boundingBox())?.width ?? 0).toBeGreaterThan(20)

  await languages.getByRole('button', { name: '简体中文' }).click()
  await expect(dialog.getByText('界面语言', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/^⟦#/)).toHaveCount(0)
})
