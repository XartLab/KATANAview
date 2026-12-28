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

/**
 * 个人偏好在存储里的键，同 src/workspace/store.ts 的 PREFS_STORAGE_KEY。那个模块引了 Lingui 的宏，Playwright 在 Node 里加载不了
 * （scripts/e2e-node-macros.test.ts），所以这里照写一份，由 src/shell/workspace/workspace-tour.test.ts 守着两边一样。
 */
const PREFS_STORAGE_KEY = 'katana.console.prefs.v1'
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

/**
 * 工作区教程（#2290）记成看过：全新的浏览器第一次进工作区会弹它，用例要的是工作区。在页面脚本之前写进个人偏好
 * （别的偏好原样留着），刷新、同源的新窗口都读得到。作为 addInitScript 传进页面跑，只能用页面里有的东西。
 */
function markTourSeen(key: string) {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    const prefs = stored && typeof stored === 'object' ? stored : {}
    localStorage.setItem(key, JSON.stringify({ ...prefs, workspaceTourSeen: true }))
  } catch {
    /* 没有 localStorage 的页面（about:blank）不管 */
  }
}

/** 打开应用，停在开屏页该去的地方（不替它进工作区）。要测工作区教程本身的传 tour: true，教程照全新的浏览器那样弹。 */
export async function openGate(page: Page, path = '/', { tour = false }: { tour?: boolean } = {}) {
  if (!tour) await page.addInitScript(markTourSeen, PREFS_STORAGE_KEY)
  await page.goto(path)
}

/**
 * 打开应用并进入最近的工作区。默认从交易布局起（见 TRADING_DESK_ARCHIVE）。
 * 要测工作区教程本身的传 tour: true，教程照全新的浏览器那样弹；要看新用户真正的第一屏（监控）传 firstScreen: true，不放存档。
 */
export async function openApp(
  page: Page,
  path = '/',
  { tour = false, firstScreen = false }: { tour?: boolean; firstScreen?: boolean } = {},
) {
  if (!firstScreen)
    await page.addInitScript(seedTradingDesk, { key: WORKSPACE_STORAGE_KEY, archive: TRADING_DESK_ARCHIVE })
  await openGate(page, path, { tour })
  await enterApp(page)
}

/**
 * 用命令搜索打开一项。页面刚画出来时快捷键可能还没挂上，直接接着打字会整串丢掉，
 * 所以等搜索框真的打开了再填，没开就再按一次；等结果出来了点那一项，不按回车猜当前项。
 */
export async function runCommand(page: Page, name: string) {
  const search = page.getByRole('dialog', { name: '命令搜索' })
  await expect(async () => {
    if (!(await search.isVisible())) await page.keyboard.press('Control+k')
    await expect(search).toBeVisible({ timeout: 2_000 })
  }).toPass()
  await search.getByRole('combobox').fill(name)
  await search.getByRole('option', { name }).first().click()
}
