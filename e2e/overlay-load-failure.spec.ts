// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

test.use({ baseURL: APP_ORIGIN })

test('浮层的分块取不到时只坏这个浮层，急停还在，恢复后重试能打开', async ({ page }) => {
  let blocked = true
  await page.route(/\/assets\/AppSettingsDialog-[^/]*\.js/, (route) => (blocked ? route.abort() : route.continue()))
  await openApp(page, '/', { firstScreen: true })
  const estop = page.getByRole('button', { name: /急停/ }).first()
  await expect(estop).toBeVisible()

  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const failed = page.getByRole('dialog', { name: '没加载出来' })
  await expect(failed).toBeVisible()
  await expect(page.getByText('Something went wrong!')).toHaveCount(0)
  // 失败期间打的字也不该走到图表快捷键、弹出品种检索。
  await page.keyboard.press('e')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(failed).toBeHidden()
  await expect(estop).toBeVisible()

  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await expect(failed).toBeVisible()
  blocked = false
  await failed.getByRole('button', { name: '重试' }).click()
  await expect(page.getByText('外观', { exact: true }).first()).toBeVisible()
})

test('浮层的分块还没到时，打的字不落到图表快捷键上，到了补进输入框', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/assets\/QuickSearch-[^/]*\.js/, async (route) => {
    await held
    await route.continue()
  })
  await openApp(page, '/', { firstScreen: true })
  const chart = page.locator('.kc-chart-plot').first()
  await chart.click()
  await page.keyboard.press('ControlOrMeta+k')
  for (const key of ['e', 'x', 'q', 'r']) await page.keyboard.press(key)
  // 图表收到 E / X / Q / R 时，有账户会撤单、平仓，没有账户会弹品种检索：两样都不该发生。
  await expect(page.getByRole('dialog')).toHaveCount(0)
  release()
  const input = page.getByRole('dialog').getByRole('combobox')
  await expect(input).toHaveValue('exqr')
  await page.keyboard.press('z')
  await expect(input).toHaveValue('exqrz')
})

test('工作区管理的分块还没到时，打的字不落到图表上', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/assets\/WorkspaceManagerDialog-[^/]*\.js/, async (route) => {
    await held
    await route.continue()
  })
  await openApp(page, '/', { firstScreen: true })
  await page.locator('.kc-chart-plot').first().click()
  await page.keyboard.press('.')
  await page.getByRole('menuitem', { name: '工作区管理…' }).click()
  // 菜单收完、接键盘的那层挂上了，按键会被它拦下（单按 Shift 不记进补字里），等到这一步再打字。
  await expect
    .poll(() =>
      page.evaluate(() => !window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', cancelable: true }))),
    )
    .toBe(true)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.keyboard.press('B')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  release()
  await expect(page.getByRole('dialog', { name: /工作区/ })).toBeVisible()
  await expect(page.getByRole('dialog', { name: '品种搜索' })).toHaveCount(0)
})

test('浮层没到时粘贴的内容也补进去；没到就关掉的话按键马上还给图表', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/assets\/QuickSearch-[^/]*\.js/, async (route) => {
    await held
    await route.continue()
  })
  await openApp(page, '/', { firstScreen: true })
  await page.locator('.kc-chart-plot').first().click()
  const holding = () =>
    page.evaluate(() => !window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', cancelable: true })))

  await page.keyboard.press('Control+k')
  await expect.poll(holding).toBe(true)
  await page.keyboard.press('Control+k')
  await expect.poll(holding).toBe(false)

  await page.keyboard.press('Control+k')
  await expect.poll(holding).toBe(true)
  await page.evaluate(() => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text', 'ETH')
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  release()
  await expect(page.getByRole('dialog').getByRole('combobox')).toHaveValue('ETH')
})

test('浮层的分块还没到时，焦点在急停上按住回车照常急停', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/assets\/QuickSearch-[^/]*\.js/, async (route) => {
    await held
    await route.continue()
  })
  await openApp(page, '/', { firstScreen: true })
  await page.locator('.kc-chart-plot').first().click()
  await page.keyboard.press('Control+k')
  await expect
    .poll(() =>
      page.evaluate(() => !window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', cancelable: true }))),
    )
    .toBe(true)
  await page.getByRole('banner').getByRole('button', { name: '全局急停' }).focus()
  await page.keyboard.down('Enter')
  // 按满时长后按钮下面的说明换成结果（名字从「急停会停什么」变成「…的急停…」）。
  await expect(page.getByRole('banner').getByRole('button', { name: /的急停/ })).toBeVisible()
  await page.keyboard.up('Enter')
  release()
})
