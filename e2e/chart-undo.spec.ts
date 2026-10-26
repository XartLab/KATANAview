// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 撤销与重做（#696，对齐表 6.17）：画一条线按 Ctrl+Z，画布上线的像素没了，Ctrl+Y 又回来；加了 RSI 按 Ctrl+Z，图例里没有它，
// 顶栏的「重做」按钮再加回来。数的是绘图默认的 TradingView 蓝（#2962ff），K 线、网格、坐标轴都不是这个颜色。

const BLUE = near('#2962ff', true)

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

async function key(page: Page, combo: string) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press(combo)
  await steady(page)
}

const blue = async (page: Page) => (await scan(page, 0, null, BLUE)).hits

test('chart-undo-drawing-keys', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  expect(await blue(page)).toBe(0)
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, 150, 250)
  await plotClick(page, 450, 120)
  const drawn = await blue(page)
  expect(drawn).toBeGreaterThan(100)

  await key(page, 'Control+KeyZ')
  await expect.poll(() => blue(page)).toBe(0)
  await key(page, 'Control+KeyY')
  await expect.poll(() => blue(page)).toBeGreaterThan(drawn * 0.5)
  // Ctrl+Shift+Z 也是重做：撤一次再用它
  await key(page, 'Control+KeyZ')
  await expect.poll(() => blue(page)).toBe(0)
  await key(page, 'Control+Shift+KeyZ')
  await expect.poll(() => blue(page)).toBeGreaterThan(drawn * 0.5)
})

test('chart-undo-indicator-toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1200, height: 400, toolbar: true })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await steady(page)
  // 顶栏的撤销、重做按钮：一开始没有可撤的，灰着
  const toolbar = page.getByRole('toolbar').first()
  const undo = toolbar.getByRole('button', { name: '撤销', exact: true })
  const redo = toolbar.getByRole('button', { name: '重做', exact: true })
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()

  // 图上按 / 开指标库，搜 RSI 回车添加
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('/')
  await page.getByRole('textbox', { name: '搜索指标' }).fill('RSI')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
  await page.keyboard.press('Escape')
  const legend = page.locator('.kc-legend.is-pane')
  await expect(legend).toContainText('RSI')

  await key(page, 'Control+KeyZ')
  await expect(legend).toHaveCount(0)
  await expect(redo).toBeEnabled()
  await redo.click()
  await expect(page.locator('.kc-legend.is-pane')).toContainText('RSI')
  await expect(redo).toBeDisabled()
  await expect(undo).toBeEnabled()
})
