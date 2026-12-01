// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

test('adds OHLC Plus from the indicator library and loads trades for the previous day', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1200,
    height: 600,
    settings: { timeframe: 'H1', loadDays: 2 },
    layers: [],
  })

  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('/')
  await page.getByRole('textbox', { name: '搜索指标' }).fill('OHLC 增强')
  await page.getByRole('option', { name: /OHLC 增强/ }).click()
  await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.kc-legend').filter({ hasText: 'OHLC+' }).first()).toBeVisible()

  await page.waitForFunction(() => {
    const bars = window.panelHarness.chart()?.mainSeries().bars()
    const latest = bars?.at(-1)
    if (!latest) return false
    const startOfDay = Math.floor(latest.time / 86_400_000) * 86_400_000
    return bars!.some((bar) => bar.time < startOfDay && bar.priceVolumes && bar.priceVolumes.length > 0)
  })
  const screenshot = testInfo.outputPath('ohlc-plus.png')
  await page.screenshot({ path: screenshot })
  await testInfo.attach('OHLC Plus added from indicator library', { path: screenshot, contentType: 'image/png' })
})
