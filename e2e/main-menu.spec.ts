// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'
import { tokenColor } from './token-color'

// 主菜单（#397）：整个应用里「菜单」的结构（工作区 ›、告警、设置 ›、帮助 ›、关于、版本信息块）、设置窗口（左栏分页 + 搜索）、关于窗口。
// 走的是完整界面（playwright.config.ts 的第三个 webServer），不是面板测试台；没有截图，只断言用户看到的。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
  .version

const REPO = 'https://github.com/XartLab/KatanaConsole'

const openMenu = async (page: Page) => {
  await page.getByRole('button', { name: '打开菜单' }).click()
  // 等菜单挂上再往下：下面有的断言用 allTextContents，它不会自己等，菜单还没挂上时读到的是空的（2026-11-11 合进 main 后在本机必现）。
  await expect(page.getByRole('menu', { name: '主菜单' })).toBeVisible()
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
    '布局',
    '我的',
    '学习',
    '提醒',
    '设置',
    '帮助',
    '关于',
  ])
})

test('brand-mark: 左上角是「一刀」标记加 KATANA 字样；菜单展开时两半错得更开', async ({ page }) => {
  const trigger = page.getByRole('button', { name: '打开菜单' })
  await expect(trigger).toContainText('KATANA')
  const mark = trigger.locator('svg.kc-brand-mark')
  const box = await mark.boundingBox()
  expect(box?.width).toBe(20)
  expect(box?.height).toBe(20)
  // 两半都是信号橙（tokens.css 的 --signal-orange，按当前主题取）。
  const halves = mark.locator('path')
  await expect(halves).toHaveCount(2)
  const orange = await tokenColor(page, '--signal-orange')
  for (const half of await halves.all()) await expect(half).toHaveCSS('fill', orange)
  // 平时沿刀口各错开 1 个单位，展开菜单后 2 个：左半的平移量翻倍。
  const shift = () => halves.first().evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).f)
  // 鼠标挪开，免得停在按钮上算成悬停。
  await page.mouse.move(600, 400)
  await expect.poll(shift).toBeCloseTo(0.951, 2)
  await openMenu(page)
  await expect.poll(shift).toBeCloseTo(1.902, 2)
})

test('submenu: 子菜单第一行和触发行齐平，离父菜单 4px，面比父菜单亮，触发行的箭头变橙', async ({ page }) => {
  await openMenu(page)
  const parent = page.getByRole('menu', { name: '主菜单' })
  const trigger = parent.getByRole('menuitem', { name: /^设置/ })
  await trigger.click()
  const submenu = page.getByRole('menu', { name: '设置' })
  await expect(submenu).toBeVisible()
  // 等入场动画停下再量。
  await expect
    .poll(async () => submenu.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  const [parentBox, triggerBox, submenuBox, firstBox] = await Promise.all([
    parent.boundingBox(),
    trigger.boundingBox(),
    submenu.boundingBox(),
    submenu.getByRole('menuitem').first().boundingBox(),
  ])
  // 齐平到一个设备像素以内：非整数缩放（1.75 倍）下浏览器把边框与定位贴到设备像素上，差出不到一个设备像素（1/1.75 ≈ 0.57px）。
  const devicePixel = 1 / (await page.evaluate(() => window.devicePixelRatio))
  expect(Math.abs((firstBox?.y ?? 0) - (triggerBox?.y ?? 0))).toBeLessThan(devicePixel)
  expect((submenuBox?.x ?? 0) - ((parentBox?.x ?? 0) + (parentBox?.width ?? 0))).toBe(4)
  // 分得出两层：子菜单的面叠了一层白，父菜单没有。
  await expect(parent).toHaveCSS('background-image', 'none')
  await expect(submenu).toHaveCSS('background-image', /rgba\(255, 255, 255, 0\.03\)/)
  // 触发行看得出开着：箭头是信号橙。
  await expect(trigger.locator('span[aria-hidden="true"]').last()).toHaveCSS(
    'color',
    await tokenColor(page, '--signal-orange'),
  )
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
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '声音' }).click()

  const dialog = page.getByRole('dialog', { name: '设置' })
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
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '时区' }).click()

  const dialog = page.getByRole('dialog', { name: '设置' })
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

// 顶栏的喇叭 2026-11-12 删掉了（用户：顶栏只留要紧的），声音页从菜单 › 设置 › 声音进。
test('settings-sound: 菜单 › 设置 › 声音打开的是设置窗口的声音页，改音量写进偏好', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menu', { name: '主菜单' }).getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '声音' }).click()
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

test('help-menu: 帮助里有日志、帮助文档（应用里打开，不是外链）与两个外链，外链是新标签里打开的 https 链接', async ({
  page,
}) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '帮助' }).click()
  const help = page.getByRole('menu', { name: '帮助' })
  await expect(help.getByRole('menuitem', { name: '日志' })).toBeVisible()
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

test('learn-menu: 学习里有快速上手（应用里打开，不是外链）与训练场', async ({ page }) => {
  await openMenu(page)
  await page.getByRole('menuitem', { name: '学习' }).click()
  const learn = page.getByRole('menu', { name: '学习' })
  const quick = learn.getByRole('menuitem', { name: '快速上手' })
  await expect(quick).not.toHaveAttribute('href', /.+/)
  await expect(learn.getByRole('menuitem', { name: '训练场 · 看盘快问（demo）' })).toBeVisible()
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
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '回放' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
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
