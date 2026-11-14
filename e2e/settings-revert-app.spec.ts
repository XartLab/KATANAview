// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 「撤销本次修改」走真的 store（#1832）：整个应用里开图表设置栏，WorkspaceCanvas 算 changed、底栏按钮发 settingsRevert、
// store 换回打开时记的快照。settings-dock-rail.spec.ts 走的是测试台自己的实现，管不到这条路径。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

test('settings-revert-app: 改一项后撤销回原值、按钮置灰、栏还开着；再改后 Esc 关栏不撤销，重开重记快照', async ({
  page,
}) => {
  await openApp(page)
  const chart = page.getByRole('region', { name: /^图表/ }).first()
  await chart.getByRole('button', { name: '设置', exact: true }).click()
  const dock = page.locator('.kc-dock')
  await expect(dock).toBeVisible()
  const padding = dock.getByRole('spinbutton', { name: '窗格内边距' })
  const undo = dock.getByRole('button', { name: '撤销本次修改' })
  const original = await padding.inputValue()
  const changed = original === '20' ? '24' : '20'
  await expect(undo).toBeDisabled()

  await padding.fill(changed)
  await padding.blur()
  await expect(padding).toHaveValue(changed)
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(padding).toHaveValue(original)
  await expect(undo).toBeDisabled()
  await expect(dock).toBeVisible()

  const again = original === '12' ? '16' : '12'
  await padding.fill(again)
  await padding.blur()
  await expect(undo).toBeEnabled()
  // blur 之后焦点在 body 上，Esc 到不了栏；先把焦点放回栏里。
  await undo.focus()
  await page.keyboard.press('Escape')
  await expect(dock).toHaveCount(0)
  await chart.getByRole('button', { name: '设置', exact: true }).click()
  await expect(dock).toBeVisible()
  await expect(dock.getByRole('spinbutton', { name: '窗格内边距' })).toHaveValue(again)
  await expect(dock.getByRole('button', { name: '撤销本次修改' })).toBeDisabled()
})
