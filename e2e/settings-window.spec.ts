// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 冒烟（#2135）：设置窗口打得开、换得了页、关得掉、记得住上次停在哪一页。走完整界面，只断言用户看到的。
// 原在 main-menu.spec.ts（#397）；颜色与阴影的断言去掉了，外观归 pixelgate。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

test('设置窗口：「设置…」打开，第一次停在「通用」；切到「时区」关掉再开仍在「时区」；底栏「完成」关窗', async ({
  page,
}) => {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  const nav = dialog.getByRole('navigation', { name: '设置页' })
  await expect(nav.getByRole('button', { name: '通用' })).toHaveAttribute('aria-current', 'true')
  await nav.getByRole('button', { name: '时区' }).click()
  await expect(nav.getByRole('button', { name: '时区' })).toHaveAttribute('aria-current', 'true')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await expect(
    page
      .getByRole('dialog', { name: '设置' })
      .getByRole('navigation', { name: '设置页' })
      .getByRole('button', { name: '时区' }),
  ).toHaveAttribute('aria-current', 'true')
})
