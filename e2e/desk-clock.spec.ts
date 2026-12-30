// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 底部时钟原来写死 UTC，跟图表、日志差 8 小时：现在跟全局显示时区走，点它能换。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 }, timezoneId: 'Asia/Shanghai' })

test('底部时钟默认是电脑的时间，换成 UTC 刷新后还在', async ({ page }) => {
  await openApp(page, '/', { firstScreen: true })
  const clock = page.locator('.kc-desk-clock')
  await expect(clock).toContainText('UTC+8')
  await clock.click()
  await page.getByRole('menuitemradio', { name: 'UTC', exact: true }).click()
  await expect(clock).toHaveAttribute('title', '显示时区：UTC')
  await expect(clock).not.toContainText('UTC+8')
  await page.reload()
  await expect(clock).toHaveAttribute('title', '显示时区：UTC')
})
