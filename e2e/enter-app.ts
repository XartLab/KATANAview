// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page } from '@playwright/test'

// 根路径现在先是开屏页（#1350）：整个应用的用例打开 `/` 之后点「进入工作台」才到工作区（路由 #/w/…）。
// 用例要的是工作区，所以都经这个函数打开；要测开屏页本身的用例（e2e/gate.spec.ts）自己 goto。
export async function enterApp(page: Page) {
  await page.getByRole('button', { name: /进入工作台/ }).click()
  await expect(page).toHaveURL(/#\/w\//)
}

/** 打开应用并进入最近的工作区。 */
export async function openApp(page: Page, path = '/') {
  await page.goto(path)
  await enterApp(page)
}
