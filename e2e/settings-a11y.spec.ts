// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { lowContrast } from './contrast'
import { SIM1, openPanel } from './support'

// 设置窗的无障碍（#220，#352 起是设置栏，#1745 起是居中的设置窗）：勾选框都有读屏器读得出的名字（axe 的 aria-toggle-field-name），文字与底色的对比度够 4.5:1（axe 的 color-contrast）。
// 整页场景的检查走 axe（e2e/a11y-regression.spec.ts）；这里要逐页、逐图层量，直接量这两样：名字取浏览器算出来的无障碍名（toHaveAccessibleName），对比度按 WCAG 公式用算出来的文字色与
// 叠好的底色算。每个面板种类的每一页、图表上每个图层的页都量一遍（左边的分类与图上的指标逐个点）。模拟行情下固定在 2026-10-08 03:00 UTC，不拍截图。

const LAYERS = [
  { id: 'rsi', ref: 'rsi', hidden: false },
  { id: 'c1', ref: 'compare', hidden: false, params: { symbol: 'SIM2USDT-PERP.SIM', color: '#3c86d8' } },
]

async function openSettings(page: Page, kind: string, layers?: typeof LAYERS) {
  await openPanel(page, { kind, symbol: SIM1, width: 1400, height: 700, toolbar: true, settingsWindow: true, layers })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await expect(page.locator('.kc-setwin')).toBeVisible()
}

/** 左边竖排的每个分类和图上的每个指标都点一遍，对每一页跑 check。 */
async function eachPage(page: Page, check: (name: string) => Promise<void>) {
  const tabs = page.locator('.kc-setwin-cat')
  // count 不等待：分类画出来之前读会读到 0
  await expect(tabs.first()).toBeVisible()
  const total = await tabs.count()
  expect(total).toBeGreaterThan(0)
  for (let i = 0; i < total; i++) {
    await tabs.nth(i).click()
    await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true')
    await check(await tabs.nth(i).locator('span').innerText())
  }
}

/** 勾选框、开关（role=checkbox / switch）都有无障碍名。 */
async function expectNamed(page: Page, where: string) {
  const boxes = await page.locator('.kc-setwin [role="checkbox"], .kc-setwin [role="switch"]').all()
  for (const [index, box] of boxes.entries())
    await expect(box, `${where}：第 ${index + 1} 个勾选框没有名字`).toHaveAccessibleName(/\S/)
}

for (const [kind, layers] of [
  ['chart', LAYERS],
  ['positions', undefined],
  ['smartTape', undefined],
  ['bookDelta', undefined],
] as const) {
  test(`设置窗（${kind}）：勾选框都有名字，文字对比度够 4.5:1`, async ({ page }) => {
    await openSettings(page, kind, layers as typeof LAYERS | undefined)
    await eachPage(page, async (name) => {
      await expectNamed(page, `${kind} · ${name}`)
      expect(await lowContrast(page, '.kc-setwin'), `${kind} · ${name}：对比度不够的文字`).toEqual([])
    })
  })
}
