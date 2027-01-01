// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from './app'

// 全新的浏览器第一次打开：初始化界面五步走完，按选的市场开工作区，刷新不再出。
test.use({ storageState: { cookies: [], origins: [] } })

test('第一次打开走完初始化界面五步', async ({ page, lane: _lane }) => {
  await page.goto('/')
  const setup = page.getByRole('dialog')
  const heading = (name: string) => expect(setup.getByRole('heading', { name })).toBeVisible()
  await heading('KATANA')
  await setup.getByRole('button', { name: '开始' }).click()
  await heading('你做什么市场')
  await setup.getByRole('button', { name: 'A 股' }).click()
  await page.keyboard.press('ArrowRight')
  await heading('连上账户')
  await expect(setup.getByRole('button', { name: '先用模拟账户' })).toBeVisible()
  await setup.getByRole('button', { name: '下一步' }).click()
  await heading('选配色')
  await setup.getByRole('button', { name: '红涨绿跌' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-updown', 'cn')
  await setup.getByRole('button', { name: '下一步' }).click()
  await heading('检查一下')
  await setup.getByRole('button', { name: '进入工作台' }).click()
  await expect(setup).toHaveCount(0)
  await expect(page).toHaveURL(/#\/w\//)
  await page.reload()
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.getByRole('heading', { name: '检查一下' })).toHaveCount(0)
})
