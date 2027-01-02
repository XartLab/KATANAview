// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { FIXED_TIME, openPanel, setTime, SIM1 } from './support'

// 回测区间固定：报告写明起止、根数、数据来源；图往前翻、来新 K 线都不改结果，点「更新到现在」或自己换一段才重算。
const MA_CROSS = EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script

test('backtest-span', async ({ page }) => {
  test.setTimeout(120_000)
  // 测试台将同宽的主图和报告并排，点开详情后滚轮仍需落在主图内。
  await page.setViewportSize({ width: 2520, height: 1100 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1240,
    height: 420,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script: MA_CROSS, params: {} }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  const details = report.getByRole('region', { name: '运行详情' })
  const span = details.getByTestId('backtest-span')
  const equity = report.locator('[data-metric="finalEquity"]')
  await report.getByRole('button', { name: '概览', exact: true }).click({ timeout: 60_000 })
  await expect(equity).toBeVisible({ timeout: 60_000 })
  await report.getByRole('button', { name: '运行详情' }).click()
  await expect(span).toContainText(/1 分钟 · 2026-10-05 .* 至 2026-10-08 .* · 4,320 根 · /)
  const before = [await span.textContent(), await equity.textContent()]

  // 图往前翻到很早，再过十分钟来十根新 K 线。
  const loaded = () => page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().length)
  const count = await loaded()
  const box = (await page.locator('#pane .kc-chart-plot').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(async () => {
    await page.mouse.wheel(-3000, 0)
    // browser-practice-allow one-shot-read: 外层 toPass 本身会重试
    expect(await loaded()).toBeGreaterThan(count + 100)
  }).toPass({ timeout: 20_000 })
  await setTime(page, FIXED_TIME + 10 * 60_000)
  // browser-practice-allow fixed-wait: 要确认来了新 K 线后数字仍然不变，只能等过这段时间
  await page.waitForTimeout(1500)
  expect([await span.textContent(), await equity.textContent()]).toEqual(before)

  await details.getByRole('button', { name: '更新到现在' }).click()
  await expect(span).not.toHaveText(before[0]!)
  await expect(span).toContainText('4,320 根')
  await expect(equity).not.toHaveText(before[1]!)

  // 自己选日期：只跑那两天。
  await details.getByRole('combobox', { name: '回测多长' }).click()
  await page.getByRole('option', { name: '自己选日期' }).click()
  const from = details.getByRole('group', { name: '回测起的日期' })
  await from.getByRole('spinbutton').nth(2).click()
  await page.keyboard.type('06')
  const to = details.getByRole('group', { name: '回测止的日期' })
  await to.getByRole('spinbutton').nth(2).click()
  await page.keyboard.type('07')
  await details.getByRole('button', { name: '按这段回测' }).click()
  await expect(span).toContainText('2,880 根', { timeout: 30_000 })
})
