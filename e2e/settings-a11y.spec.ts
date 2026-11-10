// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { lowContrast } from './contrast'
import { SIM1, openPanel } from './support'

// 设置栏的无障碍（#220，#352 起设置窗改成停靠的设置栏）：勾选框都有读屏器读得出的名字（axe 的 aria-toggle-field-name），文字与底色的对比度够 4.5:1（axe 的 color-contrast）。
// 整页场景的检查走 axe（e2e/a11y-regression.spec.ts）；这里要逐页、逐图层量，直接量这两样：名字取浏览器算出来的无障碍名（toHaveAccessibleName），对比度按 WCAG 公式用算出来的文字色与
// 叠好的底色算。每个面板种类的每一页、图表上每个图层的页都量一遍（页签与标题下拉切页）。模拟行情下固定在 2026-10-08 03:00 UTC，不拍截图。

const LAYERS = [
  { id: 'rsi', ref: 'rsi', hidden: false },
  { id: 'c1', ref: 'compare', hidden: false, params: { symbol: 'SIM2USDT-PERP.SIM', color: '#3c86d8' } },
]

async function openSettings(page: Page, kind: string, layers?: typeof LAYERS) {
  await openPanel(page, { kind, symbol: SIM1, width: 1400, height: 700, toolbar: true, settingsWindow: true, layers })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await expect(page.locator('.kc-dock')).toBeVisible()
}

/**
 * 页签（面板本体的每一页，含收进 ⌄ 菜单的）与对象下拉里的每个对象（图层）都点一遍，对每一页跑 check。
 * 页签先点第一个，再按 → 逐个走（收起的页签选中后会换进条里）。
 */
async function eachPage(page: Page, check: (name: string) => Promise<void>) {
  const first = page.locator('.kc-dock-tab').first()
  const more = page.getByRole('button', { name: '全部页签' })
  // count 不等待：页签与菜单项画出来之前读会读到 0
  await expect(first).toBeVisible()
  let total = await page.locator('.kc-dock-tab').count()
  if (await more.count()) {
    await more.click()
    const items = page.getByRole('menu', { name: '全部页签' }).locator('[role^="menuitem"]')
    await expect(items.first()).toBeVisible()
    total = await items.count()
    await page.keyboard.press('Escape')
  }
  expect(total).toBeGreaterThan(0)
  await first.click()
  for (let i = 0; i < total; i++) {
    if (i > 0) await page.keyboard.press('ArrowRight')
    await expect(page.locator('.kc-dock-tab[aria-selected="true"]')).toBeVisible()
    await check(await page.locator('.kc-dock-tab[aria-selected="true"]').innerText())
  }
  const menu = page.locator('.kc-dock-object.is-menu')
  if (!(await menu.count())) return
  await menu.click()
  const objects = page.getByRole('menu', { name: '设置对象' }).locator('[role^="menuitem"]')
  await expect(objects.first()).toBeVisible()
  const count = await objects.count()
  await page.keyboard.press('Escape')
  for (let i = 1; i < count; i++) {
    await menu.click()
    const item = page.getByRole('menu', { name: '设置对象' }).locator('[role^="menuitem"]').nth(i)
    const name = await item.innerText()
    await item.click()
    await expect(menu).toContainText(name.trim())
    await check(`图层 ${name.trim()}`)
  }
}

/** 勾选框、开关（role=checkbox / switch）都有无障碍名。 */
async function expectNamed(page: Page, where: string) {
  const boxes = await page.locator('.kc-dock [role="checkbox"], .kc-dock [role="switch"]').all()
  for (const [index, box] of boxes.entries())
    await expect(box, `${where}：第 ${index + 1} 个勾选框没有名字`).toHaveAccessibleName(/\S/)
}

for (const [kind, layers] of [
  ['chart', LAYERS],
  ['positions', undefined],
  ['smartTape', undefined],
  ['bookDelta', undefined],
] as const) {
  test(`设置栏（${kind}）：勾选框都有名字，文字对比度够 4.5:1`, async ({ page }) => {
    await openSettings(page, kind, layers as typeof LAYERS | undefined)
    await eachPage(page, async (name) => {
      await expectNamed(page, `${kind} · ${name}`)
      expect(await lowContrast(page, '.kc-dock'), `${kind} · ${name}：对比度不够的文字`).toEqual([])
    })
  })
}
