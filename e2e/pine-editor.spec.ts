// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'
import { newFromTemplate } from './new-from-template'

// 脚本编辑器照 TradingView：打字出补全和参数提示，写错的名字点一下改对，加过的脚本再按是更新那一层，图例上能打开代码。

test('补全、改错、加到图表、更新、从图例打开代码', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  await newFromTemplate(page, '量化研究')
  const editor = page.getByRole('textbox', { name: 'Pine 脚本' })
  await editor.fill('//@version=6\nindicator("补全", overlay=true)\n')
  await editor.press('Control+End')
  await editor.pressSequentially('x = ta.em')
  await expect(page.getByRole('option', { name: /^ta\.ema/ })).toBeVisible()
  await editor.press('Tab')
  await expect(editor).toContainText('x = ta.ema()')
  await expect(page.locator('.kc-pine-help [data-active]')).toHaveText('source')
  await editor.pressSequentially('close, 5')
  await expect(page.locator('.kc-pine-help [data-active]')).toHaveText('length')
  await editor.press('Escape')
  await expect(page.locator('.kc-pine-help')).toHaveCount(0)
  await editor.pressSequentially(')')
  await expect(editor).toContainText(/ta\.ema\(close, 5\)(?!\))/)
  await editor.pressSequentially('\ny = close\nplot(clsoe)')
  await expect(editor).toContainText(/y = close\s*plot/)
  const toolbar = page.getByRole('toolbar', { name: '脚本编辑器' })
  await page.locator('.kc-editor-problem').getByRole('button', { name: '改成 close' }).click()
  await expect(editor).toContainText('plot(close)')
  await toolbar.getByRole('button', { name: '加到图表' }).click()
  const update = toolbar.getByRole('button', { name: '更新图表' })
  await expect(update).toBeVisible()
  const code = page.getByRole('button', { name: '打开代码', includeHidden: true })
  await expect(code).toHaveCount(1)
  await update.click()
  await expect(page.locator('.kc-editor-side')).toContainText('已更新')
  await expect(code).toHaveCount(1)
  // 右键菜单里的查找：关掉菜单以后光标停在查找框里。
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^查找和替换/ }).click()
  await expect(page.getByRole('textbox', { name: '查找' })).toBeFocused()
  // 换一个脚本，再从图例回到这一个。
  await toolbar.getByRole('button', { name: '我的脚本' }).click()
  await page.getByRole('button', { name: '新建', exact: true }).last().click()
  await expect(editor).not.toContainText('plot(close)\n')
  await expect(toolbar.getByRole('button', { name: '我的脚本' })).not.toContainText('补全')
  await code.locator('xpath=../..').hover()
  await code.click()
  await expect(toolbar.getByRole('button', { name: '我的脚本' })).toContainText('补全')
})
