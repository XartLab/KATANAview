// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect } from '@playwright/test'
import { chart, openAndConnect } from './journeys/app'
import { withAlertService, type SetTime } from './journeys/alert-service.mjs'
import { APP_ORIGIN } from './local-service-support'
import { FIXED_TIME } from './support'

// 收进「…N」的页签有事，入口要点灯、悬停与读屏说得出是什么事（#2291、#2357，#2365 审查）；看过以后灯灭。
const test = base.extend<{ setTime: SetTime }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  setTime: async ({ page }, use) => {
    await withAlertService(APP_ORIGIN, FIXED_TIME, async (endpoint, advance) => {
      await page.addInitScript((service) => {
        Object.assign(window, {
          katanaDesktop: {
            service: () => Promise.resolve(service),
            onServiceChanged: () => () => {},
            // 外观一生效就调它（styles/appearance.ts）；缺了页面起不来，停在开屏页。
            setAppearance: () => {},
          },
        })
      }, endpoint)
      await page.clock.setFixedTime(FIXED_TIME)
      await use(async (time) => {
        await advance(time)
        await page.clock.setFixedTime(time)
      })
    })
  },
})

test('tab-attention-folded: 收起的页签来了提醒，「…N」点灯并说得出；打开它以后灯灭', async ({ page, setTime }) => {
  test.setTimeout(120_000)
  await openAndConnect(page)
  await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/现价 \d/)
  // 右下格加一个「提醒」页签，停在「市场深度」，把右栏拖窄让它收进「…N」。
  const depth = page.getByRole('tab', { name: /^市场深度/ })
  await depth.click()
  await page.getByRole('button', { name: '新建', exact: true }).press('Enter')
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: '提醒', exact: true }).click()
  await depth.click()
  const splitter = (await page.getByRole('separator', { name: '调整左右分割线' }).boundingBox())!
  await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2)
  await page.mouse.down()
  await page.mouse.move(1400, splitter.y + 100, { steps: 10 })
  await page.mouse.up()
  const more = page.getByRole('button', { name: /^更多页签（\d+）/ })
  await expect(more).toHaveAccessibleName(/^更多页签（\d+）$/)
  await expect(more.locator('.k-led')).toHaveCount(0)

  const box = (await chart(page).locator('.kc-chart-plot').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.85, { button: 'right' })
  await page.getByRole('menuitem', { name: /^在 .* 添加提醒…/ }).click()
  const dialog = page.getByRole('dialog', { name: '新建提醒' })
  await dialog.getByRole('button', { name: '创建提醒' }).click()
  await expect(dialog).toHaveCount(0)
  let step = 0
  await expect(async () => {
    step += 1
    await setTime(FIXED_TIME + step * 15 * 60_000)
    await expect(more.locator('.k-led')).toHaveCount(1, { timeout: 300 })
  }).toPass({ timeout: 60_000 })
  await expect(more).toHaveAccessibleName(/^更多页签（\d+）：提醒.*（\d+ 次告警）/)

  await more.click()
  await page.getByRole('menuitem', { name: /^提醒/ }).click()
  await expect(page.getByRole('tab', { name: /^提醒/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: /^更多页签（\d+）：/ })).toHaveCount(0)
  await expect(page.locator('.kc-tabs-more .k-led')).toHaveCount(0)
})
