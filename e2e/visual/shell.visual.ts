// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'pixelgate-cli/playwright'
import type { Page } from '@playwright/test'
import { openApp } from '../enter-app'
import { APP_ORIGIN } from '../local-service-support'

// 视觉回归试点（pixelgate，决策记录 2026-11-17，只报告不拦合并）：整个应用外壳的 5 张 DOM 截图，不含行情，不碰 canvas。
// 文件名是 .visual.ts 而不是 .spec.ts：默认的 testMatch 与 4 个分片都跳过它，只有 E2E_GROUP=visual（pnpm test:visual）才跑。
// 基线在 e2e/visual/pixelgate/baseline/visual-linux/，只提交 CI 容器里生成的；写法与审批步骤见 docs/contributing/testing.md「视觉回归」。
// 这里没有 toHaveScreenshot：pixelgate 自己截图、比对、写报告，check-browser-practice 的 screenshot-baseline 规则管的是 Playwright 的基线断言。
// 全新浏览器打开（没有预先塞存储），语言沿用仓库的 zh-CN；每个用例各开一次应用，互不依赖。
test.use({ baseURL: APP_ORIGIN })

// 顶栏右侧的本机服务状态（「未连接本机服务」…）随服务连上的快慢变，不进基线。
const serviceStatus = (page: Page) => page.getByRole('banner').getByRole('button', { name: /本机服务/ })

test.beforeEach(async ({ page }) => {
  await openApp(page)
  // 首屏的面板都画出来再截：账户页签（标签文字固定）在，说明右下一格已就位。
  await expect(page.getByRole('main').getByRole('tab', { name: /^账户/ })).toBeVisible()
})

test('workspace first screen', async ({ page, pixelgate }) => {
  await pixelgate.screenshot('workspace-first-screen', { mask: [serviceStatus(page)] })
})

test('main menu', async ({ page, pixelgate }) => {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
  // 版本信息块写着版本号、构建类型、本机服务状态，随发版与服务状态变，不进基线。
  await pixelgate.screenshot('main-menu', {
    mask: [serviceStatus(page), page.getByRole('group', { name: '版本信息' })],
  })
})

test('connections dialog', async ({ page, pixelgate }) => {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '连接', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '连接' })
  await expect(dialog.getByRole('navigation', { name: '连接分类' })).toBeVisible()
  await pixelgate.screenshot('connections-dialog', { mask: [serviceStatus(page)] })
})

test('app settings dialog', async ({ page, pixelgate }) => {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog.getByRole('navigation', { name: '设置页' })).toBeVisible()
  await pixelgate.screenshot('app-settings-dialog', { mask: [serviceStatus(page)] })
})

test('account empty state', async ({ page, pixelgate }) => {
  const main = page.getByRole('main')
  await main.getByRole('tab', { name: /^账户/ }).click()
  const accounts = main.getByRole('region', { name: /^账户/ })
  await expect(accounts.getByRole('heading', { name: '还没有连接交易账户', exact: true })).toBeVisible()
  await pixelgate.screenshot('account-empty-state', { mask: [serviceStatus(page)] })
})
