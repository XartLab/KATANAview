// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 画图跟着品种存、同步绘图（#694，对齐表 3.112–3.114）：并排两张同品种的图。不同步时在第一张画的线只在第一张；
// 绘图栏「同步绘图 › 布局内同步」以后第二张也画出这条线，之后在第一张删掉，第二张也没了。换品种线消失，换回来还在。
// 数的是画布上绘图默认蓝（#2962ff，K 线、网格、坐标轴都不是这个颜色）的像素。

const SIM2 = 'SIM2USDT-PERP.SIM'

async function open(page: Page) {
  await page.setViewportSize({ width: 1400, height: 700 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings: { showDrawingRail: true },
    width: 640,
    height: 400,
    peer: { kind: 'chart' },
  })
  await page.waitForFunction(
    () =>
      (window.panelHarness.chart('harness')?.mainSeries().bars().length ?? 0) > 0 &&
      (window.panelHarness.chart('harness2')?.mainSeries().bars().length ?? 0) > 0,
    undefined,
    { timeout: 20_000 },
  )
  await steady(page)
}

const chart = (page: Page, index: 0 | 1) => page.locator('.kc-live-chart').nth(index)
const rail = (page: Page) => page.locator('.kc-drawing-rail').first()

/** 这张图主层画布上绘图蓝的像素数。 */
async function blue(page: Page, index: 0 | 1) {
  await steady(page)
  return chart(page, index)
    .locator('canvas')
    .first()
    .evaluate((el: HTMLCanvasElement) => {
      const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
      let hits = 0
      for (let i = 0; i < data.length; i += 4)
        if (Math.abs(data[i] - 0x29) <= 8 && Math.abs(data[i + 1] - 0x62) <= 8 && Math.abs(data[i + 2] - 0xff) <= 8)
          hits++
      return hits
    })
}

async function click(target: Locator, x: number, y: number) {
  const box = (await target.boundingBox())!
  await target.page().mouse.click(box.x + x, box.y + y)
  await steady(target.page())
}

async function drawLine(page: Page) {
  await rail(page).getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await click(chart(page, 0), 150, 250)
  await click(chart(page, 0), 450, 120)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

async function pickSync(page: Page, label: string) {
  await page.locator('.kc-drawing-rail button[aria-label^="同步绘图："]').first().click()
  await page.getByRole('menuitemcheckbox', { name: label }).click()
  await expect(page.locator(`.kc-drawing-rail button[aria-label="同步绘图：${label}"]`).first()).toBeVisible()
}

test('chart-drawing-sync-layout', async ({ page }) => {
  await open(page)
  expect(await blue(page, 0)).toBe(0)
  expect(await blue(page, 1)).toBe(0)

  // 不同步：只在画的那张图上
  await drawLine(page)
  const one = await blue(page, 0)
  expect(one).toBeGreaterThan(100)
  expect(await blue(page, 1)).toBe(0)

  // 布局内同步：另一张同品种的图也画出这条线
  await pickSync(page, '布局内同步')
  await expect.poll(() => blue(page, 1)).toBeGreaterThan(one * 0.5)

  // 在第一张删掉：第二张也没了
  await click(chart(page, 0), 300, 185)
  await page.keyboard.press('Delete')
  await expect.poll(() => blue(page, 0)).toBe(0)
  await expect.poll(() => blue(page, 1)).toBe(0)
})

test('chart-drawing-sync-per-symbol', async ({ page }) => {
  await open(page)
  await drawLine(page)
  expect(await blue(page, 0)).toBeGreaterThan(100)

  // 换到另一个品种线消失，换回来还在
  await page.evaluate((symbol) => window.panelHarness.panelSymbol(symbol), SIM2)
  await expect.poll(() => blue(page, 0)).toBe(0)
  await page.evaluate((symbol) => window.panelHarness.panelSymbol(symbol), SIM1)
  await expect.poll(() => blue(page, 0), { timeout: 20_000 }).toBeGreaterThan(100)
})
