// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME } from './support'

// 壳层（#1097 底栏 + #1096 面板壳）：走完整界面，连上测试车道的本机服务（时间固定）。没有截图。
// 断言用户看到的：底栏的位置与高度、GO Bar 点了以后居中的命令搜索打开且焦点在它的输入框、SERVICE 段的延迟是数字、
// FEEDS 段点开连接窗、时钟走显示时区、点另一个面板后边缘光跟着走。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

async function openWorkspace(page: Page) {
  const lane = await lanes.create(FIXED_TIME)
  made.set(page, lane)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(FIXED_TIME)
  await openApp(page)
}

const bar = (page: Page) => page.getByRole('contentinfo', { name: '状态栏' })
const goBar = (page: Page) => bar(page).locator('.kc-gobar')
const panel = (page: Page, name: RegExp) => page.getByRole('region', { name })

/** 一个元素伪元素 ::after 上的 box-shadow（边缘光画在那里）。 */
const afterShadow = (locator: ReturnType<typeof panel>) =>
  locator.evaluate((element) => getComputedStyle(element, '::after').boxShadow)

test('底栏在工作区下面、高 44，GO Bar 与各段有尺寸，没有回放时没有 REPLAY 段', async ({ page }) => {
  await openWorkspace(page)
  await expect(bar(page)).toBeVisible()
  const box = (await bar(page).boundingBox())!
  expect(box.height).toBe(44)
  // 贴着窗口底边，在工作区画布的下面。
  expect(box.y + box.height).toBeCloseTo(900, 0)
  const main = (await page.getByRole('main').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(main.y + main.height - 1)

  const gobar = (await goBar(page).boundingBox())!
  expect(gobar.width).toBeGreaterThan(100)
  expect(gobar.height).toBeGreaterThan(20)
  await expect(goBar(page)).toContainText('搜索命令')
  // GO Bar 是 LCD 窗：黑底（bg-000）、左侧橙色 >。
  const look = await goBar(page).evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    prompt: getComputedStyle(element.querySelector('.kc-gobar-prompt')!).color,
  }))
  const token = (name: string) =>
    page.evaluate((variable) => {
      const probe = document.createElement('span')
      probe.style.color = `var(${variable})`
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }, name)
  expect(look.background).toBe(await token('--bg-000'))
  expect(look.prompt).toBe(await token('--signal-orange'))

  await expect(bar(page).getByText('REPLAY')).toHaveCount(0)
  // 顶栏不再有本机服务状态。
  await expect(page.locator('.kc-topbar .kc-status-service')).toHaveCount(0)
})

test('点 GO Bar：居中的命令搜索打开，焦点在它的输入框；Esc 关上，焦点回到 GO Bar', async ({ page }) => {
  await openWorkspace(page)
  await goBar(page).click()
  const input = page.getByRole('combobox', { name: '命令搜索' })
  await expect(input).toBeVisible()
  await expect(input).toBeFocused()
  // 弹层在窗口水平正中（居中的弹层，不是从底栏升起）。
  const popup = (await page.getByRole('dialog', { name: '命令搜索' }).boundingBox())!
  expect(Math.abs(popup.x + popup.width / 2 - 720)).toBeLessThan(4)
  expect(popup.y).toBeLessThan(300)
  await input.fill('趋势线')
  await expect(page.getByRole('option', { selected: true })).toContainText('画图工具')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '命令搜索' })).toHaveCount(0)
  await expect(goBar(page)).toBeFocused()
})

test('SERVICE 段：延迟是数字毫秒，灯是绿的；FEEDS 段点开连接窗', async ({ page }) => {
  await openWorkspace(page)
  const service = bar(page).locator('.kc-status-service')
  await expect(service).toHaveAccessibleName('已连接本机服务', { timeout: 15_000 })
  await expect(service).toHaveText(/^SERVICE\d+ms$/)
  const led = await service.locator('.k-led').evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(led).not.toBe('rgba(0, 0, 0, 0)')

  const feeds = bar(page).locator('.kc-status-feeds')
  await expect(feeds).toHaveText(/^FEEDS\d+\/\d+$/)
  expect((await feeds.boundingBox())!.width).toBeGreaterThan(40)
  await feeds.click()
  await expect(page.getByRole('dialog', { name: '连接' })).toBeVisible()
})

test('时钟走设置里的显示时区：默认 UTC 显示固定时刻，改成上海后加 8 小时', async ({ page }) => {
  await openWorkspace(page)
  const clock = bar(page).locator('.kc-status-clock')
  // FIXED_TIME 是 2026-10-08 03:00:00 UTC。
  await expect(clock).toHaveText('03:00:00')
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '时区' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('textbox', { name: '搜索时区' }).fill('上海')
  await dialog
    .getByRole('listbox', { name: '时区' })
    .getByRole('option', { name: /上海/ })
    .first()
    .click()
  await page.keyboard.press('Escape')
  await expect(clock).toHaveText('11:00:00')
})

test('焦点面板有边缘光；点另一个面板后边缘光跟着走，原面板没有；普通面板没有角括号', async ({ page }) => {
  await openWorkspace(page)
  const other = panel(page, /^市场深度/)
  const watchlist = panel(page, /^自选/)
  // 默认工作区的标题栏都带工具条、标题是隐藏的，标题色（ink-100/ink-300）由单测的 is-focused 类差覆盖；这里断言边缘光跟着焦点走。
  await other.locator('.kc-pane-content').click({ position: { x: 20, y: 20 } })
  await expect.poll(() => afterShadow(other)).toContain('0.08')
  expect(await afterShadow(other)).toMatch(/inset/)
  expect(await afterShadow(watchlist)).toBe('none')

  await watchlist.locator('.kc-pane-content').click({ position: { x: 20, y: 20 } })
  await expect.poll(() => afterShadow(watchlist)).toContain('0.08')
  expect(await afterShadow(other)).toBe('none')
  await expect(page.locator('.kc-pane-brackets')).toHaveCount(0)
})

test('悬停面板标题栏亮度 +3%', async ({ page }) => {
  await openWorkspace(page)
  const header = panel(page, /^自选/).locator('.kc-panel-header')
  await expect(header).toHaveCSS('filter', 'none')
  await header.hover({ position: { x: 60, y: 20 } })
  await expect(header).toHaveCSS('filter', 'brightness(1.03)')
})
