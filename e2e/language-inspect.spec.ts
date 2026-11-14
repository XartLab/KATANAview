// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { closeSettings, interfaceLanguageGroup, namesOf, openSettingsPage } from './language-support'
import { APP_ORIGIN } from './local-service-support'

// 检查模式（#1469）在整个应用里：设置 › 外观打开检查模式、语言选「文案 id」，主菜单里的字（「我的」）变成它的 id ⟦#哈希⟧；
// 切回简体中文恢复。哈希是 messageId('我的')：sha256('我的' + U+001F) 的 base64url 前 6 位（src/i18n/message-id.ts）。
// 检查模式下菜单项、设置窗口的名字都是 ⟦#哈希⟧，找它们用 namesOf（中文、英文、哈希三种都认）。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

test('inspect-mode-menu: 主菜单里的「我的」在「文案 id」下显示成 ⟦#哈希⟧，切回中文恢复', async ({ page }) => {
  await openApp(page)
  const hash = await page.evaluate(async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('我的\u001F'))
    return btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
      .slice(0, 6)
  })
  const dialog = await openSettingsPage(page, '外观')
  await dialog.getByRole('switch', { name: await namesOf('检查模式', 'Inspect mode') }).click()
  await interfaceLanguageGroup(dialog).getByRole('button', { name: '文案 id' }).click()
  await closeSettings(page) // 关闭按钮的名字也是文案，会变成 id，用 Esc 关

  const menuButton = page.getByRole('button', { name: await namesOf('打开菜单', 'Open menu') })
  await menuButton.click()
  const mine = page.getByRole('menuitem', { name: `⟦#${hash}⟧` })
  await expect(mine).toBeVisible()
  expect(await mine.innerText()).toBe(`⟦#${hash}⟧`)
  expect((await mine.boundingBox())?.width ?? 0).toBeGreaterThan(20)
  await expect(page.getByRole('menuitem', { name: '我的', exact: true })).toHaveCount(0) // 检查模式下它只剩 id

  // 切回简体中文：「我的」恢复。语言按钮的名字不随界面语言变，照原路回去（菜单还开着）。
  await page.getByRole('menuitem', { name: await namesOf('设置…', 'Settings…') }).click()
  await page.getByRole('button', { name: await namesOf('外观', 'Appearance') }).click()
  await interfaceLanguageGroup(dialog).getByRole('button', { name: '简体中文' }).click()
  await closeSettings(page) // 关闭按钮的名字也是文案，会变成 id，用 Esc 关
  await menuButton.click()
  await expect(page.getByRole('menuitem', { name: '我的', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: `⟦#${hash}⟧` })).toHaveCount(0)
})
