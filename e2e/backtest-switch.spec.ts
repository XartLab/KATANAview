// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { MA_CROSS_SCRIPT, PINE_STRATEGY_EXAMPLES } from '../src/analysis/script/examples'
import { openPanel, SIM1 } from './support'

const ma = JSON.stringify(MA_CROSS_SCRIPT)
const macd = PINE_STRATEGY_EXAMPLES.find((item) => item.id === 'tv-macd')!.script

/** 「运行详情」里才有「选择策略」和「跟上一次比」；开着就不再点（再点是收起）。 */
async function openDetails(page: Page) {
  const button = page.locator('#pane2').getByRole('button', { name: '运行详情' })
  await expect(button).toBeVisible({ timeout: 60_000 })
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
}

/** 「跟上一次比」点开以后才看得到改了什么和「切回上一次」。 */
async function openBefore(page: Page) {
  await openDetails(page)
  const tag = page.locator('#pane2').getByRole('button', { name: '跟上一次比', exact: true })
  if ((await tag.getAttribute('aria-expanded')) !== 'true') await tag.click()
}

/** 报告顶上一份回测一个策略按钮，按下的那个是正在看的；标题就是策略名。 */
const strategyButtons = (page: Page) => page.locator('#pane2 .kc-tester-tabs button[aria-pressed]')

async function choose(page: Page, name: string) {
  const report = page.locator('#pane2')
  await openDetails(page)
  await report.getByRole('button', { name: '选择策略' }).click()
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
      const picker = strategyButtons(page).and(page.locator('[aria-pressed="true"]'))
      const reverted = path === '切回后换'
      if (reverted) {
        await openBefore(page)
        await restore.click({ timeout: 60_000 })
      }
      await choose(page, 'RSI')
      await expect(picker).toContainText('RSI Strategy', { timeout: 30_000 })
      if (path === '换两次') {
        await choose(page, 'Supertrend')
        await expect(picker).toContainText('Supertrend', { timeout: 30_000 })
      }
      await strategyButtons(page)
        .filter({ hasText: reverted && ref === 'script' ? /MA Cross|均线交叉/ : title })
        .click()
      if (reverted) {
        await openBefore(page)
        await restore.click()
      }
      await expect(picker).toContainText(title)
      await openBefore(page)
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
    const picker = strategyButtons(page).and(page.locator('[aria-pressed="true"]'))
    await expect(picker).toContainText('RSI Strategy', { timeout: 30_000 })
    if (keep) {
      await expect(
        strategyButtons(page).filter({ hasText: ref === 'pine' ? /MACD/ : /MA Cross|均线交叉/ }),
      ).toHaveCount(1)
    } else {
      await expect(report.getByTitle(/RSI Strategy/)).toBeVisible()
      await expect(strategyButtons(page)).toHaveCount(1)
    }
  })
}
