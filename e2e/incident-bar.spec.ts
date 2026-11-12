// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME } from './support'
import { openApp } from './enter-app'

// 顶栏下的断线横幅与提示的时机（#1803），整个应用里：服务是测试车道（真服务进程、真健康检查），经 window.katanaDesktop 这个桥交给页面。
// 掐掉健康检查就是本机服务断了；放开就恢复。断言用户看到的：横幅（alert、红底、写清从几点起、影响什么）、「管理连接…」打开连接窗、
// 连接窗（模态）开着时恢复不弹提示，关了才弹「连接已恢复」（提示区读屏名字是中文「提示」），横幅收起。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

async function openWithService(page: Page) {
  const lane = await lanes.create(FIXED_TIME)
  made.set(page, lane)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await openApp(page)
}

test('本机服务断了挂红色横幅；连接窗开着时恢复不弹提示，关了才弹「连接已恢复」，横幅收起', async ({ page }) => {
  test.setTimeout(90_000)
  await openWithService(page)
  const banner = page.getByRole('alert').filter({ hasText: '本机服务断开' })
  // 先连上：顶栏连接药丸的弹出层里，本机服务那一块写「已连接」（药丸本身说的是所有连接里最差的那个，车道里的币安连不上外网）。
  // 打开页面时本来就没连上不挂横幅，连上过、断了才挂。
  await page.locator('.kc-service-status').click()
  const pop = page.getByRole('dialog', { name: '本机服务' })
  await expect(pop.locator('.kc-service-pop-rows dd', { hasText: '已连接' })).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(pop).toBeHidden()
  await expect(banner).toHaveCount(0)

  await page.route('**/health', (route) => route.abort())
  await expect(banner).toBeVisible({ timeout: 20_000 })
  await expect(banner).toContainText(/\d{2}:\d{2}:\d{2} 起；恢复前不能下单，行情和账户不更新/)
  const look = await banner.evaluate((element) => {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    return { background: style.backgroundColor, border: style.borderBottomColor, height: box.height, top: box.top }
  })
  expect(look.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(look.border).not.toBe('rgba(0, 0, 0, 0)')
  expect(look.height).toBeGreaterThanOrEqual(32)
  // 在顶栏下面，没被别的东西盖住：横幅中间那一点上最上层的元素就在横幅里。
  const covered = await banner.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && !element.contains(hit)
  })
  expect(covered).toBe(false)

  // 「管理连接…」打开连接窗（模态）；窗开着时服务恢复。
  await banner.getByRole('button', { name: '管理连接…' }).click()
  // 提示本身也是 dialog 角色（Base UI），连接窗按「不是提示的 dialog」找。
  const dialog = page.locator('[role="dialog"]:not(.kc-toast)')
  await expect(dialog).toBeVisible()
  await page.unroute('**/health')
  await expect(page.locator('.kc-incident')).toHaveCount(0, { timeout: 30_000 })
  // 横幅收了，「连接已恢复」压着不弹（焦点圈在模态窗口里，提示上的按钮键盘够不着）。多等两轮提示的检查（250 毫秒一轮）。
  await page.waitForTimeout(600)
  await expect(page.locator('.kc-toast')).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const toasts = page.getByRole('region', { name: '提示' })
  const toast = toasts.locator('.kc-toast', { hasText: '连接已恢复' })
  await expect(toast).toBeVisible()
  const toastBox = await toast.boundingBox()
  expect(toastBox!.width).toBeGreaterThan(0)
  expect(toastBox!.height).toBeGreaterThan(0)
  // 成功的样子：左边线是绿的（不是告警的橙）。
  const edge = await toast.evaluate((element) => getComputedStyle(element).borderLeftColor)
  const green = await toast.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.color = 'var(--signal-green)'
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
  expect(edge).toBe(green)
})
