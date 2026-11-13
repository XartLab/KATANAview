// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'
import { SIM1, openPanel } from './support'

// 设置栏的竖排页签栏、底栏与「撤销本次修改」（#1832），以及主菜单「设置…」记住上次的页。断言用户看到的：量出来的盒子、算出来的颜色、输入框里的值、
// 按钮是否可点、栏开没开。没有截图基线。

const gear = (page: Page) => page.locator('.kc-tool[aria-label="设置"]')
const dock = (page: Page) => page.locator('.kc-dock')

/** 栏升起的动画结束后再量位置：连续几次量到的盒子一样。 */
async function settled(target: Locator) {
  let last = ''
  for (let same = 0; same < 3;) {
    const box = JSON.stringify(await target.boundingBox())
    same = box === last ? same + 1 : 0
    last = box
    await target.page().waitForTimeout(60)
  }
}

async function openDock(page: Page) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1400,
    height: 700,
    toolbar: true,
    settingsDock: true,
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await gear(page).click()
  await expect(dock(page)).toBeVisible()
}

test('settings-dock-rail: 竖排页签 x 相同、y 递增、宽约 80；点第二个页签内容换页', async ({ page }) => {
  await openDock(page)
  const tabs = dock(page).getByRole('tab')
  await expect(tabs.first()).toBeVisible()
  const count = await tabs.count()
  expect(count).toBeGreaterThan(2)
  await settled(dock(page))
  const boxes = await Promise.all([0, 1, 2].map(async (index) => (await tabs.nth(index).boundingBox())!))
  expect(boxes[1].x).toBeCloseTo(boxes[0].x, 0)
  expect(boxes[2].x).toBeCloseTo(boxes[0].x, 0)
  expect(boxes[1].y).toBeGreaterThan(boxes[0].y)
  expect(boxes[2].y).toBeGreaterThan(boxes[1].y)
  for (const box of boxes) {
    expect(box.width).toBeGreaterThan(70)
    expect(box.width).toBeLessThanOrEqual(81)
  }
  const first = await page.locator('.kc-dock-content').innerText()
  await tabs.nth(1).click()
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'false')
  await expect.poll(() => page.locator('.kc-dock-content').innerText()).not.toBe(first)
})

test('settings-dock-rail: 改一项后「撤销本次修改」可点，点它输入框回到原值、按钮置灰、栏还开着；「完成」关栏', async ({
  page,
}) => {
  await openDock(page)
  const padding = dock(page).getByRole('spinbutton', { name: '窗格内边距' })
  const undo = dock(page).getByRole('button', { name: '撤销本次修改' })
  await expect(padding).toHaveValue('8')
  // 没改过：置灰。
  await expect(undo).toBeDisabled()
  await padding.fill('20')
  await padding.blur()
  await expect(padding).toHaveValue('20')
  await expect(undo).toBeEnabled()
  // 换到别的页再回来，快照还在，按钮仍可点。
  await dock(page).getByRole('tab').nth(1).click()
  await expect(undo).toBeEnabled()
  await dock(page).getByRole('tab').first().click()
  await expect(padding).toHaveValue('20')
  await undo.click()
  await expect(padding).toHaveValue('8')
  await expect(undo).toBeDisabled()
  await expect(dock(page)).toBeVisible()
  // 「完成」关栏（不撤销）：改了再点完成，值留着。
  await padding.fill('12')
  await padding.blur()
  await dock(page).getByRole('button', { name: '完成' }).click()
  await expect(dock(page)).toHaveCount(0)
  await gear(page).click()
  await expect(dock(page).getByRole('spinbutton', { name: '窗格内边距' })).toHaveValue('12')
  // 重新打开 = 新快照：此刻没有可撤销的。
  await expect(dock(page).getByRole('button', { name: '撤销本次修改' })).toBeDisabled()
})

test('settings-dock-rail: 「恢复默认」只清当前页；最窄 320 时底栏四个按钮都完整落在栏里', async ({ page }) => {
  await openDock(page)
  const reset = dock(page).locator('.kc-dock-foot').getByRole('button', { name: '恢复默认', exact: true })
  const padding = dock(page).getByRole('spinbutton', { name: '窗格内边距' })
  await expect(reset).toBeDisabled()
  await padding.fill('20')
  await padding.blur()
  await expect(reset).toBeEnabled()
  await reset.click()
  await expect(padding).toHaveValue('8')
  await expect(reset).toBeDisabled()
  // 拖到最窄。
  const grip = dock(page).getByRole('separator', { name: '调整设置栏宽度' })
  await grip.focus()
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await expect(grip).toHaveAttribute('aria-valuenow', '320')
  await expect.poll(async () => Math.round((await dock(page).boundingBox())!.width)).toBe(320)
  const box = (await dock(page).boundingBox())!
  const names = ['模板', '恢复默认', '撤销本次修改', '完成']
  for (const name of names) {
    const target = dock(page).locator('.kc-dock-foot').getByRole('button', { name, exact: true })
    await expect(target).toBeVisible()
    const at = (await target.boundingBox())!
    expect(at.x, `${name} 在栏内左边`).toBeGreaterThanOrEqual(box.x)
    expect(at.x + at.width, `${name} 在栏内右边`).toBeLessThanOrEqual(box.x + box.width)
    expect(at.width).toBeGreaterThan(20)
  }
})

test.describe('主菜单设置…', () => {
  test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

  test('settings-dock-rail: 「设置…」打开设置窗，第一次停在「通用」；切到「时区」关掉再开仍在「时区」；底栏「完成」关窗', async ({
    page,
  }) => {
    await openApp(page)
    await expect(page).toHaveURL(/#\/w\//)
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    const dialog = page.getByRole('dialog', { name: '设置' })
    const nav = dialog.getByRole('navigation', { name: '设置页' })
    await expect(nav.getByRole('button', { name: '通用' })).toHaveAttribute('aria-current', 'true')
    // 左栏的当前页：bg-000 底、左边 2px 橙。
    const current = await nav.getByRole('button', { name: '通用' }).evaluate((element) => {
      const style = getComputedStyle(element)
      return { bg: style.backgroundColor, shadow: style.boxShadow }
    })
    expect(current.bg).toBe('rgb(11, 11, 9)')
    expect(current.shadow).toContain('rgb(255, 106, 31)')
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
})
