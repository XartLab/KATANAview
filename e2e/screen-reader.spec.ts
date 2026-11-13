// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openPanel } from './support'
import { openApp } from './enter-app'

// 读屏会读错或被刷屏的几处（#472，来自 #470 的审计）。断言浏览器算出来的无障碍结构：有没有内容在变的实时区域、
// 控件的名字与状态、选项里有没有套可交互元素、数值的读法；不看颜色，不拍截图。

test.describe('面板测试台', () => {
  test.use({ viewport: { width: 1000, height: 640 } })

  test('成交带：速率与买入占比不是实时区域，页面上没有内容在变的 status / live；聚焦成交带时作为描述读出', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'smartTape' })
    const status = page.locator('.kc-tape-status')
    await expect(status).toContainText('笔/秒')
    // 接上行情放 10 秒：期间没有一个 role=status / aria-live 区域存在，更不会有内容在变。
    // browser-practice-allow fixed-wait: 证明行情接上 10 秒里始终没有 role=status / aria-live 区域（负向断言），没有「没发生」的状态可等
    await page.waitForTimeout(10_000)
    await expect(page.locator('#pane [role="status"], #pane [aria-live]')).toHaveCount(0)
    await expect(page.getByRole('group', { name: /逐笔成交/ })).toHaveAccessibleDescription(/笔\/秒/)
  })

  test('Bid/Ask Tape：状态条同样不是实时区域', async ({ page }) => {
    await openPanel(page, { kind: 'bidAskTape' })
    await expect(page.locator('.kc-canvas-table-status')).toContainText('段')
    await expect(page.locator('#pane [role="status"], #pane [aria-live]')).toHaveCount(0)
  })

  test('图表绘图区是有名字的 group，不是没有 role 的 div 带 aria-label', async ({ page }) => {
    await openPanel(page, { kind: 'chart' })
    const plot = page.locator('.kc-chart-plot')
    await expect(plot).toHaveAttribute('role', 'group')
    await expect(plot).toHaveAccessibleName(/图表$/)
  })

  test('品种选择器：资产列表是网格，收藏按钮在自己的格里，选项里没有嵌套的可交互元素', async ({ page }) => {
    await openPanel(page, { kind: 'chart', symbol: 'SIM1-PERP.SIM', search: true })
    await page.locator('#pane .kc-panel-state').getByRole('button', { name: '选择品种' }).click()
    const grid = page.getByRole('grid', { name: '资产' })
    await expect(grid.getByRole('row').first()).toBeVisible()
    // 原来的 role=option 里套按钮（axe nested-interactive）：现在列表里一个 option 都没有，按钮在 gridcell 里。
    await expect(page.locator('[role="option"] :is(button, a, input, select)')).toHaveCount(0)
    await expect(page.locator('.kc-ss-assets-list [role="option"], .kc-ss-assets-list [role="listbox"]')).toHaveCount(0)
    const first = grid.getByRole('row').first()
    await expect(
      first
        .getByRole('gridcell')
        .first()
        .getByRole('button', { name: /^收藏：/ }),
    ).toBeVisible()
    // 其他格没有可交互元素；行本身不含需要读屏单独处理的嵌套控件。
    await expect(first.getByRole('gridcell').nth(1).locator('button, a, input')).toHaveCount(0)
  })

  test('提醒窗：价格填 0 时输入框 aria-invalid，并写一句错误', async ({ page }) => {
    await page.goto('/agents.html?alert=SIM1USDT-PERP.SIM')
    const dialog = page.getByRole('dialog')
    const price = dialog.getByRole('spinbutton', { name: '价格' })
    await expect(price).toBeVisible()
    await price.fill('100')
    await expect(price).not.toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByRole('status')).toHaveText('')
    await price.fill('0')
    await expect(price).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByRole('status')).toHaveText('价格要大于 0')
  })
})

test.describe('完整界面', () => {
  test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await expect(page).toHaveURL(/#\/w\//)
  })

  test('分割条：aria-valuetext 说清是哪一边占几成，拖动后跟着变', async ({ page }) => {
    const splitter = page.getByRole('separator').first()
    await expect(splitter).toBeVisible()
    const now = async () => Number(await splitter.getAttribute('aria-valuenow'))
    const text = (value: number) => new RegExp(`^(左侧|上方)窗格占 ${value}%$`)
    await expect(splitter).toHaveAttribute('aria-valuetext', text(await now()))
    const before = await now()
    await splitter.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    await expect.poll(now).not.toBe(before)
    await expect(splitter).toHaveAttribute('aria-valuetext', text(await now()))
  })

  test('主菜单：打开时触发器的 aria-controls 指到存在的弹层，版本信息块里没有 role=img', async ({ page }) => {
    const trigger = page.getByRole('button', { name: '打开菜单' })
    await trigger.click()
    const menu = page.getByRole('menu', { name: '主菜单' })
    await expect(menu).toBeVisible()
    const controls = await trigger.getAttribute('aria-controls')
    expect(controls).toBeTruthy()
    expect(await page.evaluate((id) => document.getElementById(id!) !== null, controls)).toBe(true)
    const block = page.getByRole('group', { name: '版本信息' })
    await expect(block).toContainText(/本机服务/)
    await expect(block.getByRole('img')).toHaveCount(0)
  })

  test('顶栏的本机服务按钮：名字只念一遍，灯不单独带名字', async ({ page }) => {
    const chip = page.locator('.kc-service-status')
    await expect(chip).toBeVisible()
    const text = (await chip.innerText()).trim()
    await expect(chip).toHaveAccessibleName(text)
    await expect(chip.getByRole('img')).toHaveCount(0)
  })
})
