// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { expect, test } from './app'

// 全新的浏览器第一次打开：真工作台缩在右边，左边三问；键盘走得完，跳过全还原，悬停不落盘。
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1600, height: 950 } })

const heading = (page: Page, name: string) =>
  expect(page.getByRole('dialog').getByRole('heading', { name })).toBeVisible({ timeout: 15_000 })
const saved = (page: Page) =>
  page.evaluate(() => [
    localStorage.getItem('katana.console.workspace.v1') ?? '',
    localStorage.getItem('katana.console.prefs.v1') ?? '',
  ])
const paneBoxes = (page: Page) =>
  page.locator('.kc-pane').evaluateAll((list) =>
    list.map((pane) => {
      const box = pane.getBoundingClientRect()
      return [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)]
    }),
  )

async function open(page: Page) {
  await page.goto('/')
  // 开场任意键就走。
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Space')
  await heading(page, '你做什么市场？')
}

test('键盘走完三步，放大后的布局尺寸与平时一致', async ({ page, lane: _lane }) => {
  await open(page)
  const setup = page.getByRole('dialog')
  await expect(page.locator('html')).toHaveAttribute('data-onb', 'stage')
  await expect(setup.getByRole('button', { name: '数字货币' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Enter')
  await heading(page, '用哪个账户？')
  await expect(setup.getByRole('button', { name: /先用模拟账户/ })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Enter')
  await heading(page, '涨跌用什么颜色？')
  await page.keyboard.press('Escape')
  await heading(page, '用哪个账户？')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(page.locator('html')).toHaveAttribute('data-updown', 'cn')
  await page.keyboard.press('Enter')
  await expect(setup).toHaveCount(0)
  await expect(page.locator('html')).not.toHaveAttribute('data-onb')
  await expect(page).toHaveURL(/#\/w\//)
  await expect(page.locator('.kc-pane').first()).toBeVisible()
  // 选的是模拟账户：进来就已经开好、选上，下单面板不再是「没有能下单的账户」。
  await expect(page.getByText('没有能下单的账户')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByText('没有持仓')).toBeVisible()
  // 这里没接行情，下单面板还没有买入按钮：提示不露面，也不挡点击。
  await expect(page.locator('.kc-first-trade[data-placed]')).toHaveCount(0)
  const after = await paneBoxes(page)
  await page.reload()
  await expect(page.locator('.kc-pane').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: '你做什么市场？' })).toHaveCount(0)
  await expect.poll(() => paneBoxes(page)).toEqual(after)
})

test('取不到行情不换图；悬停不落盘，跳过后全部还原', async ({ page, lane: _lane }) => {
  await open(page)
  const setup = page.getByRole('dialog')
  const before = await saved(page)
  await setup.getByRole('button', { name: 'A 股' }).hover()
  // 这条测试线没有 A 股行情：取不到 K 线就保持原图，右边不换成空图。
  // browser-practice-allow fixed-wait: 断言的是一段时间内什么都不变，没有可等的条件
  await page.waitForTimeout(1000)
  await expect(page.locator('.kc-app')).not.toContainText(/600519|贵州茅台/)
  expect(await saved(page)).toEqual(before)
  await setup.getByRole('button', { name: '下一步' }).click()
  await setup.getByRole('button', { name: '下一步' }).click()
  await setup.getByRole('button', { name: '红涨绿跌' }).hover()
  await expect(page.locator('html')).toHaveAttribute('data-updown', 'cn')
  expect((await saved(page))[1]).toBe(before[1])
  await setup.getByRole('button', { name: '跳过' }).click()
  await expect(setup).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-updown', 'intl')
  await expect(page.locator('html')).not.toHaveAttribute('data-onb')
  await expect(page.locator('.kc-app')).not.toContainText(/600519|贵州茅台/)
})
