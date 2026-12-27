// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { MA_CROSS_SCRIPT, PINE_STRATEGY_EXAMPLES } from '../src/analysis/script/examples'
import { openPanel, SIM1 } from './support'

const ma = JSON.stringify(MA_CROSS_SCRIPT)
const macd = PINE_STRATEGY_EXAMPLES.find((item) => item.id === 'tv-macd')!.script

for (const [label, ref, script, params, keep] of [
  ['改过本金', 'script', ma.replace('10000', '12000'), {}, true],
  ['改过参数', 'script', ma, { fast: 3 }, true],
  ['改过 Pine 参数', 'pine', macd, { fastLength: 4 }, true],
  ['自写 Pine', 'pine', `${macd}\nplot(close)`, {}, true],
  ['原样均线交叉', 'script', ma, {}, false],
  ['原样 MACD', 'pine', macd, {}, false],
] as const) {
  test(`换成 RSI 时${keep ? '保留' : '替换'}${label}`, async ({ page }) => {
    const original = { id: 'l1', ref, hidden: false, script, params }
    await openPanel(page, {
      kind: 'chart',
      symbol: SIM1,
      width: 1240,
      height: 420,
      settings: { timeframe: 'D' },
      layers: [original],
      peer: { kind: 'backtest', symbol: null },
    })
    const report = page.locator('#pane2')
    await report.getByRole('button', { name: '选择策略' }).click({ timeout: 60_000 })
    await report.getByRole('combobox', { name: '更多回测策略' }).click()
    await page.getByPlaceholder('搜索策略，中英文名都行').fill('RSI')
    const first = page.getByRole('option').first()
    await expect(first).toContainText('RSI')
    await first.click()
    const picker = report.getByRole('combobox', { name: '哪个策略' })
    if (keep) {
      await expect(picker).toContainText('RSI Strategy', { timeout: 30_000 })
      await picker.click()
      await expect(page.getByRole('option', { name: ref === 'pine' ? /MACD/ : /MA Cross|均线交叉/ })).toHaveCount(1)
    } else {
      await expect(report.getByTitle(/RSI Strategy/)).toBeVisible({ timeout: 30_000 })
      await expect(picker).toHaveCount(0)
    }
  })
}
