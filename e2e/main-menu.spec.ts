// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 主菜单（#397）：整个应用里「菜单」的结构（工作区 ›、告警、设置 ›、帮助 ›、关于、版本信息块）、设置窗口（左栏分页 + 搜索）、关于窗口。
// 走的是完整界面（playwright.config.ts 的第三个 webServer），不是面板测试台；没有截图，只断言用户看到的。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
  .version

const REPO = 'https://github.com/XartLab/KatanaConsole'

const openMenu = async (page: Page) => {
  await page.getByRole('button', { name: '打开菜单' }).click()
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
})

test('menu-structure: 顶层从上到下照 ATAS X 的顺序，没有单独的声音与外观', async ({ page }) => {
  await openMenu(page)
  const names = await page.getByRole('menu', { name: '主菜单' }).getByRole('menuitem').allTextContents()
  expect(names.map((name) => name.replace('›', '').trim())).toEqual([
    '连接',
    '工作区',
    '我的',
    '提醒',
    '设置…',
    '帮助',
    '关于',
  ])
})

test('workspace-menu: 列出所有工作区、当前的打勾，点另一个切过去；每行可在新窗口打开', async ({ page, context }) => {
  // 再开一个标签：现在有两个工作区，当前是第二个。
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  const tabs = page.getByRole('navigation', { name: '工作区' }).getByRole('link')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'page')
  const secondHash = new URL(page.url()).hash
  const firstName = (await tabs.nth(0).innerText()).split('\n')[0]
  const secondName = (await tabs.nth(1).innerText()).split('\n')[0]

  await openMenu(page)
  await page.getByRole('menuitem', { name: '工作区', exact: true }).click()
  const submenu = page.getByRole('menu', { name: '工作区' })
  const first = submenu.getByRole('menuitemcheckbox', { name: firstName })
  const second = submenu.getByRole('menuitemcheckbox', { name: secondName })
  await expect(first).toHaveAttribute('aria-checked', 'false')
  await expect(second).toHaveAttribute('aria-checked', 'true')
  await expect(submenu.getByRole('menuitem', { name: '工作区管理…' })).toBeVisible()
  // 「工作区管理…」打开管理窗口（窗口由外壳挂着，主菜单与 . 快捷菜单共用，#726）。
  await submenu.getByRole('menuitem', { name: '工作区管理…' }).click()
  await expect(page.getByRole('dialog', { name: '工作区' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '工作区' })).toBeHidden()
  await openMenu(page)
  await page.getByRole('menuitem', { name: '工作区', exact: true }).click()

  // 每行右端的「在新窗口打开」：悬停那一行才看得见；点它开一个只看这个工作区的新窗口。
  await first.hover()
  const newWindow = submenu.getByRole('menuitem', { name: `在新窗口打开：${firstName}` })
  await expect(newWindow).toBeVisible()
  await expect(newWindow).toHaveCSS('opacity', '1')
  const popup = context.waitForEvent('page')
  await newWindow.click()
  const opened = await popup
  // 新窗口刚出来时可能还没导航到目标地址（url() 是空串，新版 Chromium 上必现）：先等地址就位再断言。
  await expect(opened).toHaveURL(/#\/w\/.+/)
  expect(new URL(opened.url()).hash).toMatch(/^#\/w\/.+/)
  expect(new URL(opened.url()).hash).not.toBe(secondHash)
  await opened.close()
  // 点了「在新窗口打开」菜单就关上。
  await expect(submenu).toHaveCount(0)

  // 点另一个工作区：切过去（地址与当前标签都变）。
  await openMenu(page)
  await page.getByRole('menuitem', { name: '工作区', exact: true }).click()
  await page.getByRole('menu', { name: '工作区' }).getByRole('menuitemcheckbox', { name: firstName }).click()
  await expect(tabs.nth(0)).toHaveAttribute('aria-current', 'page')
  expect(new URL(page.url()).hash).not.toBe(secondHash)
})

test('settings: 设置 › 声音 打开设置窗口、左栏选中「声音」；搜「音量」只剩音量一项；搜不到写没有匹配', async ({
  page,
}) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '设置…' }).click()

  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '声音' }).click()
  await expect(dialog).toBeVisible()
  const nav = dialog.getByRole('navigation', { name: '设置页' })
  await expect(nav.getByRole('button', { name: '声音' })).toHaveAttribute('aria-current', 'true')
  // 版式：左栏 200 宽在左，这一页在它右边（面板设置改成停靠栏后，窗的版式只剩设置窗口在用，样式丢了会叠成一列）。
  const navBox = (await nav.boundingBox())!
  const pageBox = (await dialog.getByRole('region', { name: '声音' }).boundingBox())!
  expect(navBox.width).toBeCloseTo(200, 0)
  expect(pageBox.x).toBeGreaterThanOrEqual(navBox.x + navBox.width - 0.5)
  // 声音页的三项都在：提示音开关、音量、试听。
  await expect(dialog.getByRole('switch', { name: '提示音' })).toBeVisible()
  await expect(dialog.getByRole('slider', { name: '音量' })).toBeVisible()
  // 试听按钮在声音页里找：左栏另有一页也叫「告警」；按事件那一节有「试听价格告警」，名字要全等。
  await expect(
    dialog.getByRole('region', { name: '声音' }).getByRole('button', { name: '提醒', exact: true }),
  ).toBeVisible()

  await dialog.getByRole('textbox', { name: '搜索设置' }).fill('音量')
  await expect(dialog.getByRole('slider', { name: '音量' })).toBeVisible()
  await expect(dialog.getByRole('switch', { name: '提示音' })).toHaveCount(0)
  await expect(
    dialog.getByRole('region', { name: '声音' }).getByRole('button', { name: '提醒', exact: true }),
  ).toHaveCount(0)
  // 命中的页在左栏标出来。
  await expect(nav.getByRole('button', { name: '声音' })).toHaveAttribute('data-hit', 'true')

  await dialog.getByRole('textbox', { name: '搜索设置' }).fill('没有这个设置')
  await expect(dialog.getByText('没有匹配的设置')).toBeVisible()
  await expect(dialog.getByRole('slider', { name: '音量' })).toHaveCount(0)

  // 清掉搜索，回到全部。
  await dialog.getByRole('textbox', { name: '搜索设置' }).fill('')
  await expect(dialog.getByRole('switch', { name: '提示音' })).toBeVisible()
})

test('settings-timezone: 设置 › 时区 打开设置窗口的时区页；搜「上海」点它打勾，存进偏好', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '设置…' }).click()

  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '时区' }).click()
  await expect(
    dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '时区' }),
  ).toHaveAttribute('aria-current', 'true')
  const list = dialog.getByRole('listbox', { name: '时区' })
  await expect(list).toBeVisible()
  expect((await list.boundingBox())!.height).toBeGreaterThan(100)
  await dialog.getByRole('textbox', { name: '搜索时区' }).fill('上海')
  const shanghai = list.getByRole('option', { name: /上海/ }).first()
  await shanghai.click()
  await expect(shanghai).toHaveAttribute('aria-selected', 'true')
  await expect(list.getByRole('option', { selected: true })).toHaveCount(1)
  // 选择存进个人偏好（跨标签页、刷新都还在）。
  await expect.poll(() => page.evaluate(() => JSON.stringify(localStorage))).toContain('Asia/Shanghai')
})

test('settings-last-page: 「设置…」打开设置窗，第一次停在「通用」；切到「时区」关掉再开仍在「时区」；底栏「完成」关窗', async ({
  page,
}) => {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  const nav = dialog.getByRole('navigation', { name: '设置页' })
  await expect(nav.getByRole('button', { name: '通用' })).toHaveAttribute('aria-current', 'true')
  // 左栏的当前页：bg-000 底、左边 2px 橙（默认 Graphite：#000000、#d97757）。
  const current = await nav.getByRole('button', { name: '通用' }).evaluate((element) => {
    const style = getComputedStyle(element)
    return { bg: style.backgroundColor, shadow: style.boxShadow }
  })
  expect(current.bg).toBe('rgb(0, 0, 0)')
  expect(current.shadow).toContain('rgb(217, 119, 87)')
  await nav.getByRole('button', { name: '时区' }).click()
  await expect(nav.getByRole('button', { name: '时区' })).toHaveAttribute('aria-current', 'true')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await expect(
    page
      .getByRole('dialog', { name: '设置' })
      .getByRole('navigation', { name: '设置页' })
      .getByRole('button', { name: '时区' }),
  ).toHaveAttribute('aria-current', 'true')
  // 主菜单里不再把设置窗的页又列一遍。
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '打开菜单' }).click()
  await expect(page.getByRole('menu', { name: '设置' })).toHaveCount(0)
})

test('settings-sound-toggle: 顶栏喇叭右键打开的是设置窗口的声音页，改音量写进偏好', async ({ page }) => {
  await page.getByRole('button', { name: /^提示音/ }).click({ button: 'right' })
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(
    dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '声音' }),
  ).toHaveAttribute('aria-current', 'true')
  const slider = dialog.getByRole('slider', { name: '音量' })
  await slider.focus()
  await page.keyboard.press('End')
  await expect(dialog.locator('.kc-sound-value')).toHaveText('100%')
})

test('about: 关于窗口有标识、产品名、版本号与构建类型、版权、源码地址与风险提示，没有许可证一行', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '关于' }).click()
  const dialog = page.getByRole('dialog', { name: '关于' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'KATANA Console' })).toBeVisible()
  await expect(dialog.getByText(`${version} · 开发构建`)).toBeVisible()
  await expect(dialog.getByText('© 2026 KATANAview contributors')).toBeVisible()
  const source = dialog.getByRole('link', { name: /github\.com\/XartLab\/KatanaConsole/ })
  await expect(source).toHaveAttribute('href', 'https://github.com/XartLab/KatanaConsole')
  await expect(source).toHaveAttribute('target', '_blank')
  await expect(dialog.getByText('本软件不构成投资建议。')).toBeVisible()
  await expect(dialog.getByText('许可证')).toHaveCount(0)
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(dialog).toHaveCount(0)
})

test('version-block: 版本信息块是不可点的灰字：版本号、构建类型、本机服务状态', async ({ page }) => {
  await openMenu(page)
  const block = page.getByRole('group', { name: '版本信息' })
  await expect(block).toContainText(`版本 ${version}`)
  await expect(block).toContainText('开发构建')
  await expect(block).toContainText(/本机服务/)
  // 不是菜单项：键盘与点击都选不到它。
  await expect(block.getByRole('menuitem')).toHaveCount(0)
  expect(await block.evaluate((node) => getComputedStyle(node).cursor)).toBe('default')
})

test('help-menu: 帮助里有快速上手、帮助文档（应用里打开，不是外链）、训练场、日志与两个外链，外链是新标签里打开的 https 链接', async ({
  page,
}) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '帮助' }).click()
  const help = page.getByRole('menu', { name: '帮助' })
  await expect(help.getByRole('menuitem', { name: '日志' })).toBeVisible()
  // 学习并进了帮助（#1832）：快速上手、训练场在这里，主菜单没有「学习」。
  await expect(help.getByRole('menuitem', { name: '快速上手' })).not.toHaveAttribute('href', /.+/)
  await expect(help.getByRole('menuitem', { name: '训练场 · 看盘快问（demo）' })).toBeVisible()
  // 帮助文档随应用打包（#1462）：菜单项不是链接，没有 href。
  await expect(help.getByRole('menuitem', { name: '帮助文档' })).not.toHaveAttribute('href', /.+/)
  for (const [name, tail] of [
    ['新功能', '/blob/main/CHANGELOG.md'],
    ['反馈问题', '/issues/new'],
  ] as const) {
    const link = help.getByRole('menuitem', { name })
    await expect(link).toHaveAttribute('href', `${REPO}${tail}`)
    await expect(link).toHaveAttribute('target', '_blank')
  }
  await help.getByRole('menuitem', { name: '日志' }).click()
  await expect(page.getByRole('region', { name: /^日志（窗格/ })).toBeVisible()
})

test('alerts: 提醒在当前格子里打开提醒面板', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '提醒' }).click()
  await expect(page.getByRole('region', { name: /^提醒（窗格/ })).toBeVisible()
})

test('settings-replay: 设置 › 回放 有本地历史的占用与清空；没连本机服务时写明原因，清空按钮不能点', async ({
  page,
}) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '回放' }).click()
  await expect(
    dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '回放' }),
  ).toHaveAttribute('aria-current', 'true')
  await expect(dialog.getByText('本地历史数据')).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveText('本机服务没连上：连上以后才能看和清空本地历史。')
  await expect(dialog.getByRole('button', { name: '清空本地历史' })).toBeDisabled()
})

test('new-panel-unbuilt: 开发构建的「新建 › 新面板」照旧列出未实装的面板并标「未实装」，已实装的不标（#722）', async ({
  page,
}) => {
  // 正式构建不列未实装的面板，由 catalog.test.ts 的 visibleCatalog 单测保证；e2e 跑的是开发服务器，只验开发模式。
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).click()
  const catalog = page.getByRole('menu', { name: '新面板' })
  const unbuilt = catalog.getByRole('menuitem', { name: /^复制交易/ })
  await expect(unbuilt).toBeVisible()
  await expect(unbuilt.locator('.k-pop-hint')).toHaveText('未实装')
  await expect(unbuilt.locator('.k-pop-hint')).toBeVisible()
  const built = catalog.getByRole('menuitem', { name: /^市场深度/ })
  await expect(built).toBeVisible()
  await expect(built).toHaveText('市场深度')
})
