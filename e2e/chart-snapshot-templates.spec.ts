// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { steady } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 截图复制到剪贴板与指标模板（#699，对齐表 TradingView 6.41、6.14）：点截图菜单的「复制图片」后读剪贴板，得到一张非空的 PNG；
// 左边的图存一个「布林 + RSI」指标模板，在右边空图上套用，右边的图例里两个指标都出现。

async function ready(page: import('@playwright/test').Page, count: number) {
  await page.waitForFunction(
    (n) =>
      document.querySelectorAll('.kc-live-chart').length >= n &&
      (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0,
    count,
    { timeout: 20_000 },
  )
  await steady(page)
}

test('chart-copy-image', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 1400, height: 700 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1200, height: 400, toolbar: true })
  await ready(page, 1)
  await page.getByRole('toolbar').first().getByRole('button', { name: '截图', exact: true }).click()
  await page.getByRole('menuitem', { name: '复制图片' }).click()
  await expect(page.getByText('图片已复制到剪贴板')).toBeVisible()
  const image = await page.evaluate(async () => {
    const items = await navigator.clipboard.read()
    const item = items.find((entry) => entry.types.includes('image/png'))
    if (!item) return null
    const blob = await item.getType('image/png')
    const bitmap = await createImageBitmap(blob)
    const head = [...new Uint8Array(await blob.slice(0, 4).arrayBuffer())]
    return { size: blob.size, width: bitmap.width, height: bitmap.height, head }
  })
  expect(image).not.toBeNull()
  expect(image!.head).toEqual([0x89, 0x50, 0x4e, 0x47])
  expect(image!.size).toBeGreaterThan(1000)
  expect(image!.width).toBeGreaterThan(100)
  expect(image!.height).toBeGreaterThan(100)
})

test('chart-indicator-template', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 380,
    toolbar: true,
    layers: [
      { id: 'b1', ref: 'bollinger', hidden: false },
      { id: 'r1', ref: 'rsi', hidden: false },
    ],
    peer: {},
  })
  await ready(page, 2)
  const left = page.locator('#pane')
  const right = page.locator('#pane2')
  await expect(left.locator('.kc-legend.is-pane')).toContainText('RSI')
  await expect(right.locator('.kc-legend.is-pane')).toHaveCount(0)
  const rightMain = await right.locator('.kc-legend:not(.is-pane)').innerText()

  // 左边：顶栏「指标模板」→ 起名存下
  await left.getByRole('button', { name: '指标模板', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '指标模板' })
  await dialog.getByRole('textbox', { name: '模板名字' }).fill('布林 + RSI')
  await dialog.getByRole('button', { name: '存成模板' }).click()
  await expect(dialog.getByRole('alert')).toContainText('已存')
  await expect(dialog.getByRole('list', { name: '存过的指标模板' })).toContainText('布林 + RSI')
  await dialog.getByRole('button', { name: '关闭' }).last().click()
  await expect(dialog).toHaveCount(0)

  // 右边空图：套用，图例里两个指标都出来
  await right.getByRole('button', { name: '指标模板', exact: true }).click()
  await page.getByRole('dialog', { name: '指标模板' }).getByRole('button', { name: '套用「布林 + RSI」' }).click()
  await expect(page.getByRole('dialog', { name: '指标模板' })).toHaveCount(0)
  await expect(right.locator('.kc-legend.is-pane')).toContainText('RSI')
  const leftMain = await left.locator('.kc-legend:not(.is-pane)').innerText()
  const bollinger = leftMain.split('\n').find((line) => /BB|布林/.test(line))
  expect(bollinger, leftMain).toBeTruthy()
  await expect(right.locator('.kc-legend:not(.is-pane)')).toContainText(bollinger!.slice(0, 2))
  expect(rightMain).not.toMatch(/BB|布林/)
})
