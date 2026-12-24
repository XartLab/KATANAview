// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { enterApp, openApp } from './enter-app'
import { expect, test, waitForNewMenuClosed } from './journeys/app'

// 模板库（#2723，对齐复盘吧首页模板库 Z106）：新建 › 从模板新建 › 浏览全部模板…。走用户的路：打开模板库 → 搜「龙虎榜」，
// 名字里没有龙虎榜、但看板里放了它的「盘前盘中盘后」也搜得到（卡片写「含 龙虎榜」）→ 收藏它 → 刷新页面重开，「已收藏」里还在 →
// 键盘 ↓ 进卡片、Enter 新建，多出一个叫这个名字的工作区，成了当前的，里面是那张看板。

const tabs = (page: Page) => page.getByRole('navigation', { name: '工作区' })

async function openLibrary(page: Page) {
  await tabs(page).getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menuitem', { name: '浏览全部模板…' }).click()
  await waitForNewMenuClosed(page)
  const dialog = page.getByRole('dialog', { name: '模板库' })
  await expect(dialog).toBeVisible()
  return dialog
}

test('模板库：搜工具名、收藏后刷新还在「已收藏」、键盘 Enter 照它新建', async ({ page, lane: _lane }) => {
  await openApp(page)

  let dialog = await openLibrary(page)
  const search = dialog.getByRole('searchbox', { name: '搜索模板' })
  await expect(search).toBeFocused()
  const cards = dialog.getByRole('list', { name: '模板' }).getByRole('listitem')

  await search.fill('龙虎榜')
  const review = cards.filter({ has: page.getByRole('button', { name: '盘前盘中盘后', exact: true }) })
  await expect(review).toHaveCount(1)
  await expect(review).toContainText('含 龙虎榜')
  // 搜到的每一份，名字、说明或「含 …」里都有龙虎榜。
  for (const text of await cards.allInnerTexts()) expect(text).toContain('龙虎榜')

  const star = review.getByRole('button', { name: '收藏：盘前盘中盘后' })
  await star.click()
  await expect(review.getByRole('button', { name: '取消收藏：盘前盘中盘后' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // 收藏存在个人偏好里：刷新页面后重开，「已收藏」里只有它。
  await page.reload()
  await enterApp(page)
  dialog = await openLibrary(page)
  await dialog.getByRole('button', { name: /^已收藏/ }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards.first().getByRole('button', { name: '盘前盘中盘后', exact: true })).toBeVisible()

  // 键盘：搜索框里按 ↓ 落到第一张卡，Enter 照它新建。
  await dialog.getByRole('searchbox', { name: '搜索模板' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(cards.first().getByRole('button', { name: '盘前盘中盘后', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(tabs(page).getByRole('link', { name: /^盘前盘中盘后/ })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.kc-board')).toBeVisible()
})
