// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 品种收藏（#234）：品种搜索的资产列表每行一颗星；「只看收藏」打开时只列收藏的资产，没有收藏时说怎么收藏。
// 断言用户看到的：星的按下状态、列表里实际剩几行、空态的字。收藏进了宿主的个人偏好（测试台跟应用走同一个纯函数）。

test.use({ viewport: { width: 1000, height: 640 } })

async function openSearch(page: Page) {
  await openPanel(page, { kind: 'chart', symbol: 'SIM1-PERP.SIM', search: true })
  await page.locator('#pane .kc-panel-state').getByRole('button', { name: '选择品种' }).click()
  const rows = page.locator('.kc-ss-asset')
  await expect(rows.first()).toBeVisible()
  return rows
}

test('symbol-favorites-star-and-filter', async ({ page }) => {
  const rows = await openSearch(page)
  const total = await rows.count()
  expect(total).toBeGreaterThan(2)
  const names = await rows.locator('.kc-ss-asset-main b').allTextContents()
  const second = rows.nth(1)
  const star = second.getByRole('button', { name: `收藏：${names[1]}` })
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await star.click()
  // 点星不是选品种：窗口还开着，面板的品种没换。
  await expect(page.locator('.kc-ss')).toBeVisible()
  await expect(second.getByRole('button', { name: `取消收藏：${names[1]}` })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => window.panelHarness.symbolFavorites())).toEqual([names[1]])
  expect(await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'symbol'))).toEqual([])
  // 只看收藏：只剩收藏的这一行，星是亮的。
  const only = page.getByRole('button', { name: '只看收藏' })
  await only.click()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.kc-ss-asset-main b')).toHaveText(names[1])
  await expect(rows.locator('.kc-ss-star.is-on')).toBeVisible()
  // 取消收藏：列表空了，说还没有收藏、怎么收藏。
  await rows.getByRole('button', { name: `取消收藏：${names[1]}` }).click()
  await expect(rows).toHaveCount(0)
  await expect(page.locator('.kc-ss-list .kc-panel-state')).toContainText('还没有收藏的品种')
  await expect(page.locator('.kc-ss-list .kc-panel-state')).toContainText('点资产左边的星')
  // 关掉「只看收藏」：全部回来。
  await only.click()
  await expect(rows).toHaveCount(total)
})

test('symbol-favorites-filter-with-search', async ({ page }) => {
  const rows = await openSearch(page)
  const names = await rows.locator('.kc-ss-asset-main b').allTextContents()
  await rows
    .nth(0)
    .getByRole('button', { name: `收藏：${names[0]}` })
    .click()
  await page.getByRole('button', { name: '只看收藏' }).click()
  await expect(rows).toHaveCount(1)
  // 搜一个收藏里没有的：有收藏、但没有匹配的，空态换成另一句。
  await page.getByLabel('搜索品种').fill(names[names.length - 1])
  await expect(rows).toHaveCount(0)
  await expect(page.locator('.kc-ss-list .kc-panel-state')).toContainText('收藏里没有匹配的品种')
})
