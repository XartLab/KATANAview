// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// 数据源里没有的品种（#111）：代码写错了一点（SIM1-PERP.SIM，正确的是 SIM1USDT-PERP.SIM）。看品种的面板都停在「无此品种」，
// 不去订阅，页面不报错；「选择品种」打开品种搜索。

const KINDS = [
  'chart',
  'dom',
  'smartTape',
  'bidAskTape',
  'allPrices',
  'heatmap',
  'bookDelta',
  'volumeStats',
  'liquidityStats',
  'marketStats',
]

for (const kind of KINDS) {
  test(`unknown-symbol-${kind}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openPanel(page, { kind, symbol: 'SIM1-PERP.SIM' })
    const state = page.locator('#pane .kc-panel-state')
    await expect(state).toContainText('无此品种')
    await expect(state).toContainText('SIM1-PERP.SIM · 数据源里没有这个品种')
    await state.getByRole('button', { name: '选择品种' }).click()
    expect(await page.evaluate(() => window.panelHarness.dialogs.map((dialog) => dialog.type))).toEqual(['instruments'])
    expect(errors).toEqual([])
  })
}

test('unknown-symbol-venue', async ({ page }) => {
  // 交易所不认识（不是「代码@交易所」）：不当成没连接，也是无此品种。
  await openPanel(page, { kind: 'chart', symbol: 'SIM1USDT.P' })
  await expect(page.locator('#pane .kc-panel-state')).toContainText('SIM1USDT.P · 数据源里没有这个品种')
})
