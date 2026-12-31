// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { FIXED_TIME } from './support'
import { withAlertService, type SetTime } from './journeys/alert-service.mjs'
import { chart, openAndConnect } from './journeys/app'

// 建价格提醒时给这一条单独选声音：选了就放一遍，存在提醒上，触发时放的就是它。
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

test('建提醒时选声音：选了放一遍，触发时放的就是这一段', async ({ page, setTime }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    const played: number[] = []
    Object.assign(window, { playedSamples: played })
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      played.push(this.buffer?.duration ?? 0)
      return start.apply(this, args)
    }
  })
  const samples = () => page.evaluate(() => (window as unknown as { playedSamples: number[] }).playedSamples)

  await openAndConnect(page)
  await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/现价 \d/)
  const box = (await chart(page).locator('.kc-chart-plot').boundingBox())!
  const item = page.getByRole('menuitem', { name: /^在 .* 添加提醒…/ })
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.85, { button: 'right' })
  await expect(item).toHaveText(/^在 [1-9]\d,\d{3}(\.\d)? 添加提醒…/)
  await item.click()
  const dialog = page.getByRole('dialog', { name: '新建提醒' })
  await expect(dialog).toContainText(/现价 \d/)

  const sound = dialog.getByRole('combobox', { name: '声音' })
  await expect(sound).toHaveText('跟随设置')
  await sound.click()
  await page.getByRole('option', { name: '爵士夜', exact: true }).click()
  await expect(sound).toHaveText('爵士夜')
  await expect.poll(async () => (await samples()).length).toBe(1)
  const [picked] = await samples()
  await dialog.getByRole('button', { name: '创建提醒' }).click()
  await expect(dialog).toHaveCount(0)

  for (let step = 1; step <= 48; step++) {
    await setTime(FIXED_TIME + step * 15 * 60_000)
    const toast = page.locator('.kc-toasts').filter({ hasText: 'SIM1USDT.P' })
    if (
      await toast.waitFor({ timeout: 300 }).then(
        () => true,
        () => false,
      )
    )
      break
  }
  await expect(page.locator('.kc-toasts')).toContainText('SIM1USDT.P')
  await expect.poll(async () => (await samples()).length).toBe(2)
  expect((await samples())[1]).toBe(picked)
})

test('价格提醒还没加载出来时盲打的数，不接到预填的价格后面', async ({ page, setTime: _setTime }) => {
  test.setTimeout(120_000)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let asked = false
  await page.route(/\/assets\/AlertDialog-[^/]*\.js/, async (route) => {
    asked = true
    await held
    await route.continue()
  })
  await openAndConnect(page)
  await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/现价 \d/)
  await expect.poll(() => asked).toBe(true)
  await chart(page).locator('.kc-chart-plot').click()
  await page.keyboard.press('Alt+a')
  // 分块被扣住时页面上还没有对话框。接键盘的那层挂上了，按键会被它拦下（单按 Shift 不记进补字里），等到这一步再打字。
  await expect
    .poll(() =>
      page.evaluate(() => !window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', cancelable: true }))),
    )
    .toBe(true)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const key of '123456') await page.keyboard.press(key)
  release()
  const price = page.getByRole('dialog', { name: '新建提醒' }).getByRole('spinbutton', { name: '价格' })
  await expect(price).toBeFocused()
  // 框里预填着现价且全选：盲打的数替换它，不接在后面拼成另一个价格。
  await expect(price).toHaveValue('123456')
})
