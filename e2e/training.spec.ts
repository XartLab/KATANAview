// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 训练场 demo 的入口（#395）：整个应用里「菜单 › 帮助 › 训练场」打开独立的静态页，页内能开始一轮，「返回工作台」回到原来的工作区。
// 走的是完整界面（playwright.config.ts 的第三个 webServer），不是面板测试台；没有截图，只断言用户看到的。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

test('training-entry', async ({ page }) => {
  // 训练页自己的控制台错误与加载失败（工作台这边没起本机服务，找服务的探测会 404，不算）。
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`)
  })

  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
  const workspaceHash = new URL(page.url()).hash

  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '帮助' }).click()
  await page.getByRole('menuitem', { name: '训练场 · 看盘快问（demo）' }).click()

  await expect(page).toHaveURL(/\/training\/quickread\.html$/)
  errors.length = 0
  await expect(page.getByRole('heading', { name: '看盘快问' })).toBeVisible()
  // 合成行情的标识常驻：看得见，而且字写的是「不是真钱」。
  const banner = page.getByRole('note')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('合成行情 · 训练用 · 不是真钱')

  await page.getByRole('button', { name: '开始一轮 · 10 题' }).click()
  const canvas = page.locator('canvas#cv')
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(200)
  expect(box?.height ?? 0).toBeGreaterThan(200)
  // 画布的像素尺寸也不是零（画过了，不只是占着位置）。
  const pixels = await canvas.evaluate((el) => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])
  expect(pixels[0]).toBeGreaterThan(0)
  expect(pixels[1]).toBeGreaterThan(0)

  expect(errors).toEqual([])

  await page.getByRole('link', { name: '返回工作台' }).click()
  // 链接指向 index.html，没有哈希：先是开屏页（#1350），回车回到最近的那个工作区（页面重新加载，工作区由本机存档接回）。
  await expect(page).toHaveURL(/\/index\.html$/)
  // 从静态页回来，开发服务器要重新编译整个应用：开屏页出来得慢。
  await expect(page.locator('.kc-gate')).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/index\\.html${workspaceHash}$`))
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
})
