// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel, openSettingsTab } from './support'

// 市场深度设置窗里的「自动」档（#1453）：内部哨兵值（价位合并 0、数量小数位 -1）不能露给用户，
// 设置窗写「自动」，工具条上价位合并显示按价格选出来的那一档，悬停说明里注明是自动。

test.use({ viewport: { width: 1400, height: 700 } })

test('市场深度：设置窗里价位合并与数量小数位写「自动」，不显示 0 和 -1', async ({ page }) => {
  await openPanel(page, { kind: 'dom', width: 1400, height: 700, toolbar: true, settingsWindow: true })
  await expect(page.locator('.kc-dom-rows')).toHaveAccessibleDescription(/买一 /, { timeout: 10_000 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '显示')
  const grouping = page.getByRole('spinbutton', { name: '价位合并' })
  const digits = page.getByRole('spinbutton', { name: '数量小数位' })
  await expect(grouping).toHaveValue('自动')
  await expect(digits).toHaveValue('自动')
  // 工具条上是选出来的那一档（一个正数），悬停说明里注明「自动」，跟设置窗说的是同一件事。
  const tool = page.locator('.kc-tool[aria-label^="价位合并："]')
  await expect(tool).toHaveAttribute('aria-label', /^价位合并：[\d.]+（自动）$/)
  await expect(tool).toContainText(/^[\d.]+/)
  // 手动设一档以后设置窗写出这个数，悬停说明不再带「自动」。
  await grouping.fill('5')
  await expect(grouping).toHaveValue('5')
  await digits.fill('3')
  await expect(digits).toHaveValue('3')
  await expect(tool).not.toHaveAttribute('aria-label', /自动/)
})
