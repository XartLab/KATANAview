// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'

// 根路径先是开屏页（#1350、#2353）：服务正常且离开期间没事，它直接进工作区（路由 #/w/…）；有事（交班清单）或服务有问题（连接诊断）
// 才停下来等回车。用例要的是工作区，所以都经这个函数：已经到了工作区就不动，停在开屏页就点「进入工作台」。
// 要测开屏页本身的用例（e2e/gate.spec.ts）用 openGate，自己看它去了哪。
export async function enterApp(page: Page) {
  const enter = page.getByRole('button', { name: /进入工作台|Enter workspace/ })
  const inWorkspace = () => /#\/w\//.test(page.url())
  // 「进入工作台」只在交班清单与连接诊断里有；还在问的那一小会儿两样都没有，接着等。
  await expect
    .poll(async () => (inWorkspace() ? 'workspace' : (await enter.isVisible()) ? 'gate' : 'wait'), { timeout: 30_000 })
    .not.toBe('wait')
  if (!inWorkspace()) await enter.click()
  await expect(page).toHaveURL(/#\/w\//)
}

/** 工作区存档的键，同 src/workspace/model.ts 的 WORKSPACE_STORAGE_KEY（同样由 src/workspace/templates/templates.test.ts 守着两边一样）。 */
const WORKSPACE_STORAGE_KEY = 'katana.console.workspace.v1'

/**
 * 旧的交易布局首屏（图表、自选、品种详情、右下一格叠着市场深度 / 仓位 / 订单 / 账户）的存档。新用户的首屏现在是「监控」（#2355），
 * 而绝大多数用例要的是图表加自选加盘口梯：它们照旧从这份存档起，不在每个用例里重搭布局。存档由 src/workspace/templates/templates.test.ts 守着：
 * 版本变了它读不回来、测试会红，重新生成即可（说明在那条测试里）。
 */
const TRADING_DESK_ARCHIVE = readFileSync(join(import.meta.dirname, 'fixtures', 'trading-desk-archive.json'), 'utf8')

/** 全新的浏览器里（还没有工作区存档）放上旧的交易布局。刷新、新窗口时存档已在，原样不动。作为 addInitScript 传进页面跑。 */
function seedTradingDesk({ key, archive }: { key: string; archive: string }) {
  try {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, archive)
  } catch {
    /* 没有 localStorage 的页面（about:blank）不管 */
  }
}

/** 打开应用，停在开屏页该去的地方（不替它进工作区）。初始化界面由 playwright.config.ts 的 storageState 记成做过。 */
export async function openGate(page: Page, path = '/') {
  await page.goto(path)
}

/**
 * 打开应用并进入最近的工作区。默认从交易布局起（见 TRADING_DESK_ARCHIVE）。
 * 要测工作区教程本身的传 tour: true，进去以后从菜单打开它；要看新用户真正的第一屏（监控）传 firstScreen: true，不放存档。
 */
export async function openApp(
  page: Page,
  path = '/',
  { tour = false, firstScreen = false }: { tour?: boolean; firstScreen?: boolean } = {},
) {
  if (!firstScreen)
    await page.addInitScript(seedTradingDesk, { key: WORKSPACE_STORAGE_KEY, archive: TRADING_DESK_ARCHIVE })
  await openGate(page, path)
  await enterApp(page)
  if (tour) await openTour(page)
}

/** 菜单 › 帮助 › 工作区教程。 */
export async function openTour(page: Page) {
  await page.locator('.kc-menu-trigger').click()
  await page.getByRole('menuitem', { name: '帮助' }).click()
  await page.getByRole('menuitem', { name: '工作区教程' }).click()
}

/**
 * 用命令搜索打开一项。页面刚画出来时快捷键可能还没挂上，直接接着打字会整串丢掉，
 * 所以等搜索框真的打开了再填，没开就再按一次；等结果出来了点那一项，不按回车猜当前项。
 */
export async function runCommand(page: Page, name: string) {
  const search = page.getByRole('dialog', { name: '命令搜索' })
  await expect(async () => {
    if (!(await search.isVisible())) await page.keyboard.press('Control+k')
    await expect(search).toBeVisible()
  }).toPass()
  await search.getByRole('combobox').fill(name)
  await search.getByRole('option', { name }).first().click()
}
