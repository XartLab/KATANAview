// SPDX-License-Identifier: AGPL-3.0-only
import { openApp } from './enter-app'
import { expect, test } from './journeys/app'

// 顶栏放不下时，全局急停仍要整个在屏幕里、没被别的按钮盖住。只量位置，不按它。
test('窄屏顶栏：全局急停和交易锁整个看得见、点得到', async ({ page, lane: _lane }) => {
  await openApp(page)
  const estop = page.getByRole('banner').getByRole('button', { name: '全局急停' })
  const lock = page.locator('.kc-topbar .kc-trade-lock')
  for (const width of [320, 390, 600]) {
    await page.setViewportSize({ width, height: 800 })
    for (const button of [estop, lock]) {
      await expect(button, `${width}px`).toBeInViewport({ ratio: 1 })
      await expect
        .poll(
          () =>
            button.evaluate((node) => {
              const box = node.getBoundingClientRect()
              return [box.left + 2, box.left + box.width / 2, box.right - 2].every((x) =>
                node.contains(document.elementFromPoint(x, box.top + box.height / 2)),
              )
            }),
          { message: `${width}px` },
        )
        .toBe(true)
    }
  }
})
