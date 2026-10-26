// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, scan, steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 对象树面板（#633）：和图表同在联动组 A，常驻列出那张图上的指标与绘图；在面板里隐藏、锁定、移除，图上跟着变。
// 绘图的默认颜色是 TradingView 出厂的蓝（#2962ff），K 线、网格、坐标轴都不是这个颜色（同 chart-drawings.spec.ts）。

const BLUE = near('#2962ff', true)
const band = { x0: 0, y0: 190, x1: 600, y1: 210 }

async function openWithTree(page: Page) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    layers: [{ id: 'rsi', ref: 'rsi', hidden: false }],
    width: 640,
    height: 400,
    peer: { kind: 'objects', group: 'A' },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await steady(page)
}

async function drawHorizontalLine(page: Page) {
  await page.locator('#pane .kc-chart-plot').focus()
  await page.keyboard.press('Alt+KeyH')
  const box = (await page.locator('#pane .kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + 300, box.y + 200)
  await steady(page)
}

test('object-tree-lists-and-hides-drawing', async ({ page }) => {
  await openWithTree(page)
  const tree = page.locator('#pane2')
  await expect(tree.getByRole('region', { name: '指标' })).toContainText('RSI')
  await expect(tree.getByRole('region', { name: '绘图' })).toContainText('图上没有绘图。')

  await drawHorizontalLine(page)
  const drawings = tree.getByRole('region', { name: '绘图' })
  await expect(drawings.getByRole('button', { name: '水平线', exact: true })).toBeVisible()
  expect((await scan(page, 0, band, BLUE)).hits).toBeGreaterThan(0)

  // 在对象树里隐藏：图上的蓝线没了；再显示回来。
  await drawings.getByRole('button', { name: '隐藏', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, band, BLUE)).hits).toBe(0)
  await drawings.getByRole('button', { name: '显示', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, band, BLUE)).hits).toBeGreaterThan(0)

  // 锁定的不能移除；解锁后移除，图上没了，列表回到空态。
  await drawings.getByRole('button', { name: '锁定', exact: true }).click()
  await expect(drawings.getByRole('button', { name: '移除', exact: true })).toBeDisabled()
  await drawings.getByRole('button', { name: '解锁', exact: true }).click()
  await drawings.getByRole('button', { name: '移除', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, band, BLUE)).hits).toBe(0)
  await expect(drawings).toContainText('图上没有绘图。')
})

test('object-tree-removes-indicator-through-panel-action', async ({ page }) => {
  await openWithTree(page)
  const indicators = page.locator('#pane2').getByRole('region', { name: '指标' })
  await indicators.getByRole('button', { name: '移除', exact: true }).click()
  // 列表读的是那张图的配置：配置里的图层没了，这里才会空。
  await expect(indicators).toContainText('图上没有指标。')
})

test('object-tree-empty-without-chart-in-group', async ({ page }) => {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    width: 640,
    height: 400,
    peer: { kind: 'objects', group: 'B' },
  })
  await expect(page.locator('#pane2')).toContainText('同组没有图表')
})

test('object-tree-drawing-removed-from-edit-bar', async ({ page }) => {
  // 选中绘图的编辑条（#1039）上点删除：线没了，对象树的绘图列表少一项。
  await openWithTree(page)
  const drawings = page.locator('#pane2').getByRole('region', { name: '绘图' })
  await drawHorizontalLine(page)
  await expect(drawings.getByRole('button', { name: '水平线', exact: true })).toBeVisible()
  expect((await scan(page, 0, band, BLUE)).hits).toBeGreaterThan(0)

  await page
    .locator('#pane')
    .getByRole('toolbar', { name: '绘图编辑条' })
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await steady(page)
  expect((await scan(page, 0, band, BLUE)).hits).toBe(0)
  await expect(drawings.getByRole('button', { name: '水平线', exact: true })).toHaveCount(0)
  await expect(drawings).toContainText('图上没有绘图。')
})
