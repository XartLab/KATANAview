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

// #3301：模态弹窗里触发急停后，不在遮罩后面开说明面板，第一下 Esc 直接关掉弹窗。
test('弹窗里按满急停后不在遮罩后开面板，一下 Esc 关闭弹窗', async ({ page }) => {
  await openApp(page)
  await page.keyboard.press('Control+k')
  const button = page.locator('.kc-estop-float button')
  await expect(button).toBeVisible()
  const box = (await button.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(page.locator('.kc-estop-float [role="status"]')).toBeVisible({ timeout: 5_000 })
  await page.mouse.up()
  await expect(page.locator('.kc-estop-pop')).toHaveCount(0)
  await button.focus()
  await page.keyboard.press('Escape')
  await expect(button).toHaveCount(0)

  // 顶栏先打开急停面板后再开弹窗，聚焦弹窗里的急停按 Esc 同样一下关闭弹窗。
  await page.locator('.kc-estop-toggle').click()
  await expect(page.locator('.kc-estop-pop')).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(button).toBeVisible()
  await expect(page.locator('.kc-estop-pop')).toHaveCount(0)
  await button.focus()
  await page.keyboard.press('Escape')
  await expect(button).toHaveCount(0)
})
