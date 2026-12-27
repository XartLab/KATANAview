// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { MA_CROSS_SCRIPT, PINE_STRATEGY_EXAMPLES } from '../src/analysis/script/examples'
import { openPanel, SIM1 } from './support'

const ma = JSON.stringify(MA_CROSS_SCRIPT)
const macd = PINE_STRATEGY_EXAMPLES.find((item) => item.id === 'tv-macd')!.script

async function choose(page: Page, name: string) {
  const report = page.locator('#pane2')
  await report.getByRole('button', { name: '选择策略' }).click({ timeout: 60_000 })
  await report.getByRole('combobox', { name: '更多回测策略' }).click()
  await page.getByPlaceholder('搜索策略，中英文名都行').fill(name)
  const first = page.getByRole('option').first()
  await expect(first).toContainText(name)
  await first.click()
}

for (const [label, ref, script, builtin, title, change] of [
  ['改稿', 'script', ma.replace('10000', '12000'), ma, /MA Cross|均线交叉/, '12000'],
  ['自写 Pine', 'pine', `${macd}\nplot(close)`, macd, /MACD/, 'plot(close)'],
  [
    '自写脚本',
    'script',
    ma.replace('MA Cross', 'My crossover').replace('fast > slow', 'fast >= slow'),
    ma,
    /My crossover/,
    'fast >= slow',
  ],
] as const) {
  for (const path of ['直接换', '切回后换', '换两次']) {
    test(`${label} · ${path} · 能找回原稿`, async ({ page }) => {
      const layer = { id: 'l1', ref, hidden: false, script, before: { script: builtin } }
      await openPanel(page, {
        kind: 'chart',
        symbol: SIM1,
        width: 1240,
        height: 420,
        settings: { timeframe: 'D' },
        layers: [layer],
        peer: { kind: 'backtest', symbol: null },
      })
      const report = page.locator('#pane2')
      const restore = report.getByRole('button', { name: '切回上一次' })
      const picker = report.getByRole('combobox', { name: '哪个策略' })
      const reverted = path === '切回后换'
      if (reverted) await restore.click({ timeout: 60_000 })
      await choose(page, 'RSI')
      await expect(picker).toContainText('RSI Strategy', { timeout: 30_000 })
      if (path === '换两次') {
        await choose(page, 'Supertrend')
        await expect(picker).toContainText('Supertrend', { timeout: 30_000 })
      }
      await picker.click()
      await page.getByRole('option', { name: reverted && ref === 'script' ? /MA Cross|均线交叉/ : title }).click()
      if (reverted) await restore.click()
      await expect(picker).toContainText(title)
      await report.getByRole('button', { name: '看改了哪几行' }).click()
      await expect(report.getByRole('region', { name: '跟上一次比' })).toContainText(change)
    })
  }
}

for (const [label, ref, script, params, keep] of [
  ['改过参数', 'script', ma, { fast: 3 }, true],
  ['改过 Pine 参数', 'pine', macd, { fastLength: 4 }, true],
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
    await choose(page, 'RSI')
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
