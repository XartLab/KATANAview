// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// #3288：模态弹窗的遮罩盖住顶栏，弹窗里要另有一个点得到的急停。只查几何与遮挡，不按满 2 秒。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1366, height: 768 } })

test('弹窗开着时急停仍在最上层，关掉后收回', async ({ page }) => {
  await openApp(page)
  await expect(page.locator('.kc-topbar .kc-estop-hold')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  const button = page.locator('.kc-estop-float button')
  await expect(button).toBeVisible()
  const box = (await button.boundingBox())!
  const hit = await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.kc-estop-float')), [
    box.x + box.width / 2,
    box.y + box.height / 2,
  ] as const)
  expect(hit).toBe(true)
  await page.keyboard.press('Escape')
  await expect(button).toHaveCount(0)
})
